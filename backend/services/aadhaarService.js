const { config } = require('../config/env');

const MAX_PROVIDER_TIMEOUT_MS = 15000;
const DEFAULT_DIGITAP_DIGILOCKER_DETAILS_URL = 'https://api.digitap.ai/ent/v1/kyc/get-digilocker-details';

function buildAuthorizationHeader() {
  const scheme = String(config.bifrost.authScheme || '').trim();
  return scheme ? `${scheme} ${config.bifrost.apiToken}` : config.bifrost.apiToken;
}

function getDigitapConfig() {
  const clientId = normalizeText(process.env.DIGITAP_CLIENT_ID || config.digitap?.clientId);
  const clientSecret = normalizeText(process.env.DIGITAP_CLIENT_SECRET || config.digitap?.clientSecret);
  const url = normalizeText(process.env.DIGITAP_DIGILOCKER_DETAILS_URL || DEFAULT_DIGITAP_DIGILOCKER_DETAILS_URL);
  return { clientId, clientSecret, url };
}

function resolveProviderTimeoutMs(configuredTimeoutMs) {
  const numeric = Number(configuredTimeoutMs);
  if (!Number.isFinite(numeric) || numeric <= 0) return MAX_PROVIDER_TIMEOUT_MS;
  return Math.min(numeric, MAX_PROVIDER_TIMEOUT_MS);
}

function createProviderTimeoutSignal(timeoutMs = MAX_PROVIDER_TIMEOUT_MS) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(resolveProviderTimeoutMs(timeoutMs));
  }

  return undefined;
}

function findFirstValue(input, keyPatterns) {
  const seen = new Set();
  const queue = [input];

  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== 'object' || seen.has(current)) continue;
    seen.add(current);

    if (Array.isArray(current)) {
      queue.push(...current);
      continue;
    }

    for (const [key, value] of Object.entries(current)) {
      const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (keyPatterns.some((pattern) => pattern.test(normalizedKey)) && value !== null && value !== undefined && value !== '') {
        return value;
      }

      if (value && typeof value === 'object') {
        queue.push(value);
      }
    }
  }

  return undefined;
}

function normalizeText(value) {
  return String(value || '').trim();
}

function decodeXmlValue(value) {
  return normalizeText(value)
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function findFirstXml(input) {
  const seen = new Set();
  const queue = [input];

  while (queue.length) {
    const current = queue.shift();
    if (typeof current === 'string') {
      const text = decodeXmlValue(current);
      if (/<\??xml|<OfflinePaperlessKyc|<UidData|<Poi|<Poa|<Pht/i.test(text)) {
        return text;
      }
      continue;
    }

    if (!current || typeof current !== 'object' || seen.has(current)) continue;
    seen.add(current);

    if (Array.isArray(current)) {
      queue.push(...current);
      continue;
    }

    queue.push(...Object.values(current));
  }

  return '';
}

function parseXmlAttributes(xml, tagName) {
  const match = xml.match(new RegExp(`<${tagName}\\b([^>]*)>`, 'i')) ||
    xml.match(new RegExp(`<${tagName}\\b([^>]*)\\/?>`, 'i'));
  if (!match) return {};

  const attributes = {};
  const attributePattern = /([:\w-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let attributeMatch;

  while ((attributeMatch = attributePattern.exec(match[1])) !== null) {
    attributes[attributeMatch[1]] = decodeXmlValue(attributeMatch[3] ?? attributeMatch[4] ?? '');
  }

  return attributes;
}

function getXmlText(xml, tagName) {
  const match = xml.match(new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i'));
  return match ? normalizeText(match[1]) : '';
}

function compactAddress(parts) {
  return parts
    .map(normalizeText)
    .filter(Boolean)
    .filter((value, index, all) => all.indexOf(value) === index)
    .join(', ');
}

function normalizeFatherName(value) {
  return normalizeText(value)
    .replace(/^(?:s\/o|d\/o|w\/o|c\/o|son of|daughter of|wife of|care of)[:\s]*/i, '')
    .trim();
}

function normalizeGender(value) {
  const text = normalizeText(value);
  if (!text) return '';
  const upper = text.toUpperCase();
  if (upper === 'M' || upper === 'MALE') return 'Male';
  if (upper === 'F' || upper === 'FEMALE') return 'Female';
  return text;
}

function normalizeAddressValue(value) {
  if (!value) return '';
  if (typeof value === 'string') return normalizeText(value);
  if (typeof value === 'object' && !Array.isArray(value)) {
    return compactAddress([
      value.co,
      value.house,
      value.street,
      value.landmark || value.lm,
      value.loc,
      value.vtc,
      value.po,
      value.subdist,
      value.dist || value.district,
      value.city,
      value.state,
      value.pc || value.pincode,
      value.country,
    ]);
  }
  return '';
}

function normalizePhoto(value) {
  const text = normalizeText(value).replace(/\s/g, '');
  if (!text) return '';
  if (/^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(text)) return text;
  if (/^data:/i.test(text)) return '';
  if (!/^[A-Za-z0-9+/=]+$/.test(text)) return '';
  return `data:image/jpeg;base64,${text}`;
}

function parseAadhaarXml(xml) {
  if (!xml) return {};

  const root = parseXmlAttributes(xml, 'OfflinePaperlessKyc');
  const uidData = parseXmlAttributes(xml, 'UidData');
  const poi = parseXmlAttributes(xml, 'Poi');
  const poa = parseXmlAttributes(xml, 'Poa');
  const pht = getXmlText(xml, 'Pht');
  const address = compactAddress([
    poa.co,
    poa.house,
    poa.street,
    poa.lm,
    poa.loc,
    poa.vtc,
    poa.po,
    poa.subdist,
    poa.dist,
    poa.state,
    poa.pc,
    poa.country,
  ]);
  const referenceId = normalizeText(root.referenceId || root.referenceid);
  const uid = normalizeText(uidData.uid || uidData.UID || poi.uid || poi.UID || root.uid || root.UID);

  return {
    aadhaarMasked: referenceId ? `Reference ID: ${referenceId}` : uid || '',
    address,
    careOf: normalizeText(poa.co),
    dob: normalizeText(poi.dob || poi.yob),
    fatherName: normalizeFatherName(poa.co),
    fullName: normalizeText(poi.name),
    gender: normalizeText(poi.gender),
    mobile: normalizeText(poi.m),
    photoDataUrl: normalizePhoto(pht),
  };
}

function getUpstreamMessage(payload) {
  if (!payload || typeof payload !== 'object') return '';

  const value = (
    payload.message ||
    payload.errorMessage ||
    payload.error_message ||
    payload.msg ||
    (payload.data && typeof payload.data === 'object' && (
      payload.data.message ||
      payload.data.errorMessage ||
      payload.data.error_message ||
      payload.data.msg
    ))
  );

  return typeof value === 'string' ? value.trim() : '';
}

function isTransientProviderMessage(value) {
  return /handshake|timeout|timed?\s*out|network|socket|econn|fetch failed/i.test(String(value || ''));
}

function getPublicProviderMessage(message, upstreamMessage) {
  if (isTransientProviderMessage(upstreamMessage) || isTransientProviderMessage(message)) {
    return 'Aadhaar provider did not respond in time. Please retry in a few minutes.';
  }

  return upstreamMessage || message;
}

function makeBifrostError(message, payload, status) {
  const upstreamMessage = getUpstreamMessage(payload);
  const details = [
    status ? `status ${status}` : '',
    upstreamMessage,
  ].filter(Boolean).join(': ');

  const error = new Error(details ? `${message} (${details})` : message);
  error.statusCode = 502;
  error.publicMessage = getPublicProviderMessage(message, upstreamMessage);
  error.retryable = status ? status >= 500 : true;
  error.upstreamStatus = status || null;
  error.upstreamResponse = payload;
  return error;
}

function normalizeAadhaarResponse(payload) {
  const data = payload && typeof payload === 'object'
    ? (payload.model && typeof payload.model === 'object'
      ? payload.model
      : payload.data && typeof payload.data === 'object'
        ? payload.data
        : payload)
    : payload;
  const xmlDetails = parseAadhaarXml(findFirstXml(payload));

  const fullName = normalizeText(
    findFirstValue(data, [/^fullname$/, /^name$/, /^customername$/]),
  );
  const dob = normalizeText(
    findFirstValue(data, [/^dob$/, /^dateofbirth$/, /^birthdate$/]),
  );
  const rawGender = normalizeText(
    findFirstValue(data, [/^gender$/, /^sex$/]),
  );
  const mobile = normalizeText(
    findFirstValue(data, [/^mobile$/, /^mobilenumber$/, /^phone$/]),
  );
  const aadhaarMasked = normalizeText(
    findFirstValue(data, [
      /^aadhaarmasked$/, /^aadharmasked$/, /^adhaarmasked$/, /^adharmasked$/,
      /^maskedaadhaar$/, /^maskedaadhar$/, /^maskedadhaar$/, /^maskedadhar$/,
      /^maskedadharnumber$/, /^maskedaadhaarnumber$/, /^maskedadharnum$/, /^maskedaadhaarnum$/,
      /^aadhaarnumber$/, /^aadharnumber$/, /^adhaarnumber$/, /^adharnumber$/,
      /^aadhaar$/, /^aadhar$/, /^adhaar$/, /^adhar$/,
      /^aadhaarno$/, /^aadhaarnum$/, /^aadharno$/, /^aadharnum$/,
      /^uid$/, /^maskeduid$/, /^uidmasked$/
    ]),
  );
  const rawAddress = findFirstValue(data, [/^address$/, /^fulladdress$/, /^careofaddress$/, /^permanentaddress$/]);
  const address = normalizeAddressValue(rawAddress);
  const careOf = normalizeText(
    findFirstValue(data, [/^careof$/, /^co$/, /^fathername$/, /^guardianname$/]),
  );
  const rawFatherName = normalizeText(
    findFirstValue(data, [/^fathername$/]),
  );
  const rawPhoto = findFirstValue(data, [/^image$/, /^photo$/, /^pht$/, /^photodataurl$/, /^aadhaarimage$/]);

  return {
    aadhaarMasked: /^<\??xml|<OfflinePaperlessKyc|<UidData/i.test(aadhaarMasked)
      ? xmlDetails.aadhaarMasked || ''
      : aadhaarMasked || xmlDetails.aadhaarMasked || '',
    address: address || xmlDetails.address || '',
    careOf: careOf || xmlDetails.careOf || '',
    dob: dob || xmlDetails.dob || '',
    fatherName: normalizeFatherName(rawFatherName || careOf) || xmlDetails.fatherName || '',
    fullName: fullName || xmlDetails.fullName || '',
    gender: normalizeGender(rawGender || xmlDetails.gender || ''),
    mobile: mobile || xmlDetails.mobile || '',
    photoDataUrl: normalizePhoto(rawPhoto) || xmlDetails.photoDataUrl || '',
  };
}

function hasNormalizedDetails(normalized) {
  return Boolean(
    normalized &&
    (normalized.fullName || normalized.aadhaarMasked || normalized.address || normalized.dob || normalized.photoDataUrl),
  );
}

async function parseJsonPayload(response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

async function requestDigitapAadhaarData(normalizedUniqueId, digitap) {
  const requestBody = { transactionId: normalizedUniqueId };
  const authToken = Buffer.from(`${digitap.clientId}:${digitap.clientSecret}`).toString('base64');
  let response;

  try {
    response = await fetch(digitap.url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authToken}`,
        'Content-Type': 'application/json',
      },
      signal: createProviderTimeoutSignal(MAX_PROVIDER_TIMEOUT_MS),
      body: JSON.stringify(requestBody),
    });
  } catch (error) {
    const message = error.name === 'TimeoutError' || error.name === 'AbortError'
      ? `Request timed out after ${MAX_PROVIDER_TIMEOUT_MS}ms`
      : error.message;
    throw makeBifrostError('Unable to reach Digitap Aadhaar provider.', { message });
  }

  const payload = await parseJsonPayload(response);
  if (!response.ok) {
    throw makeBifrostError('Digitap Aadhaar provider rejected the request.', payload, response.status);
  }

  const numericCode = Number(payload?.code);
  const numericHttpStatus = Number(payload?.httpStatus || payload?.statusCode);
  if (
    payload?.error === true ||
    (Number.isFinite(numericHttpStatus) && numericHttpStatus >= 400) ||
    (String(payload?.code || '').trim() && Number.isFinite(numericCode) && numericCode >= 400)
  ) {
    throw makeBifrostError('Digitap Aadhaar provider returned an error response.', payload, numericHttpStatus || numericCode || response.status);
  }

  const normalized = normalizeAadhaarResponse(payload);
  if (!payload?.model && !payload?.data && !hasNormalizedDetails(normalized)) {
    throw makeBifrostError('Digitap Aadhaar provider returned no details.', payload, response.status);
  }

  return {
    payload,
    requestBody,
    uniqueId: normalizedUniqueId,
    ...normalized,
  };
}

async function requestBifrostAadhaarData(normalizedUniqueId) {
  const requestBody = { uniqueId: normalizedUniqueId };
  const timeoutMs = resolveProviderTimeoutMs(config.bifrost.timeoutMs);
  let response;

  try {
    response = await fetch(config.bifrost.aadhaarApiUrl, {
      method: 'POST',
      headers: {
        Authorization: buildAuthorizationHeader(),
        'Content-Type': 'application/json',
      },
      signal: createProviderTimeoutSignal(timeoutMs),
      body: JSON.stringify(requestBody),
    });
  } catch (error) {
    const message = error.name === 'TimeoutError' || error.name === 'AbortError'
      ? `Request timed out after ${timeoutMs}ms`
      : error.message;
    throw makeBifrostError('Unable to reach Aadhaar provider.', { message });
  }

  const payload = await parseJsonPayload(response);
  if (!response.ok) {
    throw makeBifrostError('Aadhaar provider rejected the request.', payload, response.status);
  }

  if (payload && payload.error === true) {
    throw makeBifrostError('Aadhaar provider returned an error response.', payload, response.status);
  }

  return {
    payload,
    requestBody,
    uniqueId: requestBody.uniqueId,
    ...normalizeAadhaarResponse(payload),
  };
}

async function requestAadhaarData(uniqueId) {
  const normalizedUniqueId = normalizeText(uniqueId);
  if (!normalizedUniqueId) {
    const error = new Error('Aadhaar unique ID is missing for this lead.');
    error.statusCode = 400;
    error.publicMessage = 'Aadhaar unique ID is missing for this lead.';
    throw error;
  }

  const digitap = getDigitapConfig();
  const hasDigitap = Boolean(digitap.clientId && digitap.clientSecret);
  const hasBifrost = Boolean(config.bifrost.aadhaarApiUrl && config.bifrost.apiToken);

  if (!hasDigitap && !hasBifrost) {
    const error = new Error('Aadhaar API is not configured.');
    error.statusCode = 500;
    error.publicMessage = 'Aadhaar API is not configured on the backend.';
    throw error;
  }

  let digitapError = null;
  if (hasDigitap) {
    try {
      return await requestDigitapAadhaarData(normalizedUniqueId, digitap);
    } catch (error) {
      digitapError = error;
      if (!hasBifrost) throw error;
    }
  }

  try {
    return await requestBifrostAadhaarData(normalizedUniqueId);
  } catch (bifrostError) {
    throw bifrostError || digitapError;
  }
}

module.exports = {
  normalizeAadhaarResponse,
  requestAadhaarData,
};
