const fs = require('fs');
const path = require('path');
const activityModel = require('../models/activityModel');
const auditModel = require('../models/auditModel');
const leadModel = require('../models/leadModel');
const leadStatusModel = require('../models/leadStatusModel');
const loanAgreementModel = require('../models/loanAgreementModel');
const sanctionModel = require('../models/sanctionModel');
const digioService = require('../services/digioService');
const loanAgreementService = require('../services/loanAgreementService');
const { documentOutputDir, isGcsOnlyMode, resolveUploadPath: resolveConfiguredUploadPath, uploadPath, syncUploadedFile } = require('../config/uploads');
const { notFound, success } = require('../utils/http');
const { privateDocumentName } = require('../utils/documentStorage');

const signedDir = uploadPath('agreements', 'signed');

async function getLeadOr404(res, leadId) {
  const lead = await leadModel.findById(leadId);
  if (!lead) {
    notFound(res, 'Lead not found');
    return null;
  }

  return lead;
}

async function getLatestLoanAgreement(req, res) {
  const lead = await getLeadOr404(res, req.params.id);
  if (!lead) return null;

  const agreement = await loanAgreementModel.findLatestByLead(lead);
  return success(res, agreement);
}

async function sendLoanAgreementForEsign(req, res) {
  const lead = await getLeadOr404(res, req.params.id);
  if (!lead) return null;

  const sanction = await sanctionModel.findLatestByLead(lead);
  if (!sanction) {
    const error = new Error('Sanction letter is required before generating loan agreement.');
    error.statusCode = 400;
    error.publicMessage = error.message;
    throw error;
  }

  if (sanction.status === 'superseded' || lead.status === 'Lost') {
    const error = new Error('Loan agreement cannot be sent for a superseded sanction or rejected lead.');
    error.statusCode = 400;
    error.publicMessage = error.message;
    throw error;
  }

  if (sanction.customerDecision !== 'accepted') {
    const error = new Error('Customer must ACCEPT the sanction letter before loan agreement can be sent for eSign.');
    error.statusCode = 400;
    error.publicMessage = error.message;
    throw error;
  }


  let agreement = await loanAgreementModel.createForLead(lead, sanction, {
    provider: 'digio',
    status: 'draft',
    user: req.body?.user || req.user?.name || 'Credit Manager',
    metadata: {
      sanctionId: sanction.id,
      source: 'credit-manager',
    },
  });

  const pdf = await loanAgreementService.generateLoanAgreementPdf({ lead, sanction, agreement });
  agreement = await loanAgreementModel.updatePdf(agreement.id, {
    pdfPath: pdf.relativePath,
    metadata: {
      signatureCoordinates: pdf.signatureCoordinates,
      generatedAt: new Date().toISOString(),
    },
  });

  try {
    const providerResponse = await digioService.sendLoanAgreement({
      lead,
      sanction,
      agreement,
      pdfAbsolutePath: pdf.absolutePath,
      signatureCoordinates: pdf.signatureCoordinates,
    });
    agreement = await loanAgreementModel.markSent(agreement.id, {
      providerDocumentId: providerResponse.providerDocumentId,
      providerRequestId: providerResponse.providerRequestId,
      providerStatus: providerResponse.providerStatus,
      signingUrl: providerResponse.signingUrl,
      metadata: {
        request: providerResponse.request,
        response: providerResponse.rawResponse,
        signatureCoordinates: pdf.signatureCoordinates,
      },
    });

    await leadStatusModel.createForLead(lead, {
      source: 'loan_agreement_esign',
      actor: req.body?.user || req.user?.name || 'Credit Manager',
      actorRole: req.user?.role || 'credit-manager',
      sourceKey: `loan-agreement-sent:${agreement.id}`,
      stageKey: 'agreement_sent_for_esign',
      publicStatus: 'Agreement sent for eSign',
      title: 'Agreement sent for eSign',
      description: 'Your loan agreement has been sent for electronic signature.',
      metadata: {
        loanAgreementId: agreement.id,
        agreementNumber: agreement.agreementNumber,
        provider: agreement.provider,
        providerDocumentId: agreement.providerDocumentId,
        providerStatus: agreement.providerStatus,
      },
    });

    await activityModel.createForLead(lead, {
      type: 'document',
      description: 'Loan agreement sent to customer for Digio eSign',
      user: req.body?.user || req.user?.name || 'Credit Manager',
      metadata: {
        loanAgreementId: agreement.id,
        providerDocumentId: agreement.providerDocumentId,
        status: agreement.status,
        notification: 'digio_provider',
      },
    });
    await auditModel.create(req, {
      action: 'lead.loan_agreement_esign_send',
      entityType: 'lead_loan_agreement',
      entityId: String(agreement.id),
      lead,
      metadata: {
        provider: agreement.provider,
        providerDocumentId: agreement.providerDocumentId,
        providerStatus: agreement.providerStatus,
        notification: 'digio_provider',
      },
    });

    return success(res, agreement, 'Loan agreement sent for Digio eSign. Customer will receive Digio provider notification.', 201);
  } catch (error) {
    agreement = await loanAgreementModel.markFailed(agreement.id, {
      errorMessage: error.publicMessage || error.message || 'Unable to send loan agreement for eSign',
      providerStatus: 'failed',
      metadata: {
        providerError: error.providerResponse || null,
        providerMessage: error.providerMessage || null,
        hint: error.hint || null,
        signatureCoordinates: pdf.signatureCoordinates,
      },
    });

    await auditModel.create(req, {
      action: 'lead.loan_agreement_esign_failed',
      entityType: 'lead_loan_agreement',
      entityId: String(agreement.id),
      lead,
      metadata: {
        provider: agreement.provider,
        error: agreement.errorMessage,
      },
    });

    const publicError = new Error(agreement.errorMessage);
    publicError.statusCode = error.statusCode || 502;
    publicError.publicMessage = agreement.errorMessage;
    throw publicError;
  }
}

function isAgreementCompleted(status) {
  const normalized = String(status || '').toLowerCase();
  return ['complete', 'completed', 'signed', 'executed'].includes(normalized);
}

function safeFileSegment(value, fallback = 'document') {
  return String(value || fallback)
    .trim()
    .replace(/[^a-z0-9_-]+/gi, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80) || fallback;
}

function signedAgreementFileName(agreement) {
  const agreementNumber = safeFileSegment(agreement.agreementNumber, 'loan-agreement');
  const signer = safeFileSegment(agreement.signerName, 'borrower');
  return `${agreementNumber}-${signer}-signed-agreement.pdf`;
}

async function saveSignedPdfBuffer(agreement, fileBuffer) {
  if (!fileBuffer || !fileBuffer.length) return '';
  if (!Buffer.isBuffer(fileBuffer) || fileBuffer.subarray(0, 5).toString() !== '%PDF-') {
    const error = new Error('The provider did not return a valid signed PDF. Please retry.');
    error.statusCode = 502; error.publicMessage = error.message; throw error;
  }

  const targetDir = typeof documentOutputDir === 'function' ? documentOutputDir('agreements', 'signed') : signedDir;
  await fs.promises.mkdir(targetDir, { recursive: true });
  const fileName = privateDocumentName(signedAgreementFileName(agreement));
  const absolutePath = path.join(targetDir, fileName);
  const relativePath = `/uploads/agreements/signed/${fileName}`;
  await fs.promises.writeFile(absolutePath, fileBuffer);
  let syncedResult = null;
  if (typeof syncUploadedFile === 'function') {
    syncedResult = await syncUploadedFile(absolutePath, relativePath);
  }
  if (syncedResult && typeof isGcsOnlyMode === 'function' && isGcsOnlyMode() && typeof fs.promises?.unlink === 'function') {
    await fs.promises.unlink(absolutePath).catch(() => {});
  }
  return relativePath;
}

async function fetchAndSaveSignedPdf(agreement, providerStatus = {}) {
  if (agreement.signedPdfPath) {
    const gcs = require('../config/gcs');
    if (typeof gcs.isGCSConfigured === 'function' && gcs.isGCSConfigured() && typeof gcs.checkGCSFileExists === 'function') {
      if (await gcs.checkGCSFileExists(agreement.signedPdfPath)) {
        return agreement.signedPdfPath;
      }
    }
  }

  const existingSignedPath = resolveUploadPath(agreement.signedPdfPath);
  if (existingSignedPath && fs.existsSync(existingSignedPath)) return agreement.signedPdfPath;

  if (providerStatus.documentBase64) {
    return saveSignedPdfBuffer(agreement, Buffer.from(providerStatus.documentBase64, 'base64'));
  }

  if (!agreement.providerDocumentId) return '';

  const signedPdf = await digioService.downloadSignedDocument(agreement.providerDocumentId);
  return saveSignedPdfBuffer(agreement, signedPdf);
}

function resolveUploadPath(relativePath) {
  return resolveConfiguredUploadPath(relativePath);
}

async function sendPdfFile(res, filePath, downloadName) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${downloadName}"`);
  return res.sendFile(filePath);
}

async function refreshLoanAgreementStatus(req, res) {
  const lead = await getLeadOr404(res, req.params.id);
  if (!lead) return null;

  let agreement = await loanAgreementModel.findLatestByLead(lead);
  if (!agreement) {
    const error = new Error('Loan agreement has not been sent yet.');
    error.statusCode = 400;
    error.publicMessage = error.message;
    throw error;
  }

  if (!agreement.providerDocumentId) {
    agreement = await loanAgreementModel.findLatestWithProviderDocumentByLead(lead);
    if (!agreement) {
      const error = new Error('Digio document id is not available for this lead yet.');
      error.statusCode = 400;
      error.publicMessage = error.message;
      throw error;
    }
  }

  const providerStatus = await digioService.getDocument(agreement.providerDocumentId);
  const nextMetadata = {
    ...(agreement.metadata || {}),
    latestProviderStatus: providerStatus.rawResponse,
    refreshedAt: new Date().toISOString(),
    refreshedBy: req.body?.user || req.user?.name || 'Credit Manager',
  };

  if (isAgreementCompleted(providerStatus.providerStatus)) {
    let signedPdfPath = '';
    let signedPdfError = null;
    try {
      signedPdfPath = await fetchAndSaveSignedPdf(agreement, providerStatus);
    } catch (error) {
      signedPdfError = {
        message: error.publicMessage || error.message || 'Unable to fetch signed PDF from Digio',
        providerResponse: error.providerResponse || null,
      };
    }

    if (!signedPdfPath) {
      const error = new Error('Verified signed document is not available yet. Retry later.');
      error.statusCode = 503; error.publicMessage = error.message; throw error;
    }
    agreement = await loanAgreementModel.markSigned(agreement.id, {
      providerStatus: providerStatus.providerStatus || 'completed',
      signedAt: providerStatus.signedAt,
      signedPdfPath,
      metadata: {
        ...nextMetadata,
        digioVerification: require('../utils/digioEvidence').issueEvidence({ ...agreement, signedPdfPath }, providerStatus),
        ...(signedPdfError ? { signedPdfFetchError: signedPdfError } : {}),
      },
    });

    await leadStatusModel.createForLead(lead, {
      source: 'loan_agreement_esign',
      actor: agreement.signerName || req.body?.user || req.user?.name || 'Customer',
      actorRole: 'customer',
      sourceKey: `loan-agreement-signed:${agreement.id}`,
      stageKey: 'agreement_signed',
      publicStatus: 'Agreement signed',
      title: 'Agreement signed',
      description: 'Your signed agreement has been received and is pending disbursement review.',
      occurredAt: providerStatus.signedAt || new Date(),
      metadata: {
        loanAgreementId: agreement.id,
        agreementNumber: agreement.agreementNumber,
        provider: agreement.provider,
        providerDocumentId: agreement.providerDocumentId,
        providerStatus: agreement.providerStatus,
        signedPdfPath: agreement.signedPdfPath,
      },
    });

    await activityModel.createForLead(lead, {
      type: 'document',
      description: signedPdfPath
        ? 'Loan agreement signed PDF fetched from Digio'
        : 'Loan agreement eSign status refreshed from Digio',
      user: req.body?.user || req.user?.name || 'Credit Manager',
      metadata: {
        loanAgreementId: agreement.id,
        providerDocumentId: agreement.providerDocumentId,
        providerStatus: agreement.providerStatus,
      },
    });
  } else {
    agreement = await loanAgreementModel.updateProviderStatus(agreement.id, {
      providerStatus: providerStatus.providerStatus || agreement.providerStatus || 'requested',
      signingUrl: providerStatus.signingUrl || digioService.buildSigningUrl(agreement.providerDocumentId),
      metadata: nextMetadata,
    });
  }

  await auditModel.create(req, {
    action: 'lead.loan_agreement_esign_refresh',
    entityType: 'lead_loan_agreement',
    entityId: String(agreement.id),
    lead,
    metadata: {
      providerDocumentId: agreement.providerDocumentId,
      providerStatus: agreement.providerStatus,
      status: agreement.status,
    },
  });

  return success(res, agreement, 'Loan agreement status refreshed from Digio.');
}

async function downloadSignedLoanAgreement(req, res) {
  const lead = await getLeadOr404(res, req.params.id);
  if (!lead) return null;

  let agreement = await loanAgreementModel.findLatestByLead(lead);
  if (!agreement) {
    const error = new Error('Loan agreement has not been sent yet.');
    error.statusCode = 404;
    error.publicMessage = error.message;
    throw error;
  }

  if (!agreement.providerDocumentId) {
    const agreementWithDocument = await loanAgreementModel.findLatestWithProviderDocumentByLead(lead);
    if (agreementWithDocument) agreement = agreementWithDocument;
  }

  const downloadName = signedAgreementFileName(agreement);
  const gcs = require('../config/gcs');
  if (agreement.signedPdfPath && typeof gcs.isGCSConfigured === 'function' && gcs.isGCSConfigured()) {
    if (await gcs.streamFromGCS(agreement.signedPdfPath, res, {
      contentType: 'application/pdf',
      filename: downloadName,
    })) {
      return;
    }
  }

  const existingSignedPath = resolveUploadPath(agreement.signedPdfPath);
  if (existingSignedPath && fs.existsSync(existingSignedPath)) {
    return sendPdfFile(res, existingSignedPath, downloadName);
  }

  if (agreement.signedPdfPath) {
    if (await gcs.streamFromGCS(agreement.signedPdfPath, res, {
      contentType: 'application/pdf',
      filename: downloadName,
    })) {
      return;
    }
  }

  if (!agreement.providerDocumentId) {
    const error = new Error('Digio document id is not available for this agreement.');
    error.statusCode = 404;
    error.publicMessage = error.message;
    throw error;
  }

  const providerStatus = await digioService.getDocument(agreement.providerDocumentId);
  if (!isAgreementCompleted(providerStatus.providerStatus || agreement.providerStatus || agreement.status)) {
    const error = new Error(`Loan agreement is not signed yet. Current status: ${providerStatus.providerStatus || agreement.providerStatus || agreement.status}.`);
    error.statusCode = 409;
    error.publicMessage = error.message;
    throw error;
  }

  let signedPdfPath = '';
  try {
    signedPdfPath = await fetchAndSaveSignedPdf(agreement, providerStatus);
  } catch (error) {
    const publicError = new Error(error.publicMessage || error.message || 'Unable to fetch signed PDF from Digio.');
    publicError.statusCode = error.statusCode || 502;
    publicError.publicMessage = publicError.message;
    throw publicError;
  }

  agreement = await loanAgreementModel.markSigned(agreement.id, {
    providerStatus: providerStatus.providerStatus || 'completed',
    signedAt: providerStatus.signedAt,
    signedPdfPath,
    metadata: {
      ...(agreement.metadata || {}),
      latestProviderStatus: providerStatus.rawResponse,
      signedPdfDownloadedAt: new Date().toISOString(),
      digioVerification: require('../utils/digioEvidence').issueEvidence({ ...agreement, signedPdfPath }, providerStatus),
    },
  });

  await leadStatusModel.createForLead(lead, {
    source: 'loan_agreement_esign',
    actor: req.user?.name || 'Credit Manager',
    actorRole: req.user?.role || 'credit-manager',
    sourceKey: `loan-agreement-signed:${agreement.id}`,
    stageKey: 'agreement_signed',
    publicStatus: 'Agreement signed',
    title: 'Agreement signed',
    description: 'Your signed agreement has been received and is pending disbursement review.',
    occurredAt: providerStatus.signedAt || new Date(),
    metadata: {
      loanAgreementId: agreement.id,
      agreementNumber: agreement.agreementNumber,
      provider: agreement.provider,
      providerDocumentId: agreement.providerDocumentId,
      providerStatus: agreement.providerStatus,
      signedPdfPath: agreement.signedPdfPath,
    },
  });

  await activityModel.createForLead(lead, {
    type: 'document',
    description: 'Signed loan agreement downloaded from Digio archive',
    user: req.user?.name || 'Credit Manager',
    metadata: {
      loanAgreementId: agreement.id,
      providerDocumentId: agreement.providerDocumentId,
      signedPdfPath: agreement.signedPdfPath,
    },
  });

  const savedPath = resolveUploadPath(agreement.signedPdfPath);
  if (!savedPath || !fs.existsSync(savedPath)) {
    if (agreement.signedPdfPath && await gcs.streamFromGCS(agreement.signedPdfPath, res, {
      contentType: 'application/pdf',
      filename: downloadName,
    })) {
      return;
    }
    const error = new Error('Signed PDF was fetched but could not be found on the server.');
    error.statusCode = 404;
    error.publicMessage = error.message;
    throw error;
  }

  return sendPdfFile(res, savedPath, downloadName);
}

async function getDigioDiagnostics(req, res) {
  return success(res, {
    config: digioService.getMaskedConfig(),
    checkedAt: new Date().toISOString(),
  });
}

async function receiveDigioWebhook(req, res) {
  const payload = digioService.normalizeWebhookPayload(req.body || {});
  let agreement = payload.providerDocumentId
    ? await loanAgreementModel.findByProviderDocumentId(payload.providerDocumentId)
    : null;

  if (!agreement && payload.referenceNum) {
    agreement = await loanAgreementModel.findByAgreementNumber(payload.referenceNum);
  }

  if (!agreement) {
    return success(res, { received: true, matched: false }, 'Webhook received.');
  }

  if (!agreement.providerDocumentId) return res.status(422).json({ success: false, message: 'Provider document reference is required.' });
  const verified = await digioService.getDocument(agreement.providerDocumentId);
  if (verified.providerDocumentId && verified.providerDocumentId !== agreement.providerDocumentId) return res.status(422).json({ success: false, message: 'Provider document mismatch.' });
  if (agreement.status === 'signed' && agreement.signedPdfPath) return success(res, { received: true, matched: true });
  payload.status = verified.providerStatus;
  payload.signedAt = verified.signedAt;
  payload.raw = { verifiedProviderStatus: verified.providerStatus };
  let signedPdfPath = '';
  const isCompleted = isAgreementCompleted(verified.providerStatus);

  if (isCompleted) {
    let signedPdfError = null;
    if (!signedPdfPath) {
      try {
        signedPdfPath = await fetchAndSaveSignedPdf(agreement);
      } catch (error) {
        signedPdfError = {
          message: error.publicMessage || error.message || 'Unable to fetch signed PDF from Digio',
          providerResponse: error.providerResponse || null,
        };
      }
    }

    if (!signedPdfPath) return res.status(503).json({ success: false, message: 'Verified signed document is not available yet. Retry later.' });

    agreement = await loanAgreementModel.markSigned(agreement.id, {
      providerStatus: payload.status || 'completed',
      signedAt: payload.signedAt,
      signedPdfPath,
      metadata: {
        ...(agreement.metadata || {}),
        digioVerification: require('../utils/digioEvidence').issueEvidence({ ...agreement, signedPdfPath }, verified),
        webhook: payload.raw,
        ...(signedPdfError ? { signedPdfFetchError: signedPdfError } : {}),
      },
    });

    const lead = await leadModel.findById(agreement.applicationId || agreement.leadId);
    if (lead) {
      await leadStatusModel.createForLead(lead, {
        source: 'digio_webhook',
        actor: agreement.signerName || 'Customer',
        actorRole: 'customer',
        sourceKey: `loan-agreement-signed:${agreement.id}`,
        stageKey: 'agreement_signed',
        publicStatus: 'Agreement signed',
        title: 'Agreement signed',
        description: 'Your signed agreement has been received and is pending disbursement review.',
        occurredAt: agreement.signedAt || payload.signedAt || new Date(),
        metadata: {
          loanAgreementId: agreement.id,
          agreementNumber: agreement.agreementNumber,
          provider: agreement.provider,
          providerDocumentId: agreement.providerDocumentId,
          providerStatus: agreement.providerStatus,
          signedAt: agreement.signedAt,
          signedPdfPath: agreement.signedPdfPath,
        },
      });
      await activityModel.createForLead(lead, {
        type: 'document',
        description: 'Customer completed Digio eSign for loan agreement',
        user: agreement.signerName || 'Customer',
        metadata: {
          loanAgreementId: agreement.id,
          providerDocumentId: agreement.providerDocumentId,
          signedAt: agreement.signedAt,
        },
      });
      await auditModel.create(req, {
        action: 'lead.loan_agreement_signed',
        entityType: 'lead_loan_agreement',
        entityId: String(agreement.id),
        lead,
        metadata: {
          providerDocumentId: agreement.providerDocumentId,
          signedAt: agreement.signedAt,
        },
      });
    }
  }

  return success(res, { received: true, matched: true }, 'Webhook processed.');
}

module.exports = {
  downloadSignedLoanAgreement,
  getDigioDiagnostics,
  getLatestLoanAgreement,
  receiveDigioWebhook,
  refreshLoanAgreementStatus,
  sendLoanAgreementForEsign,
};
