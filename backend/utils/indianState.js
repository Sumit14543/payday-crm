const CANONICAL_STATES = [
  'Andaman and Nicobar Islands',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Jammu and Kashmir',
  'Arunachal Pradesh',
  'Himachal Pradesh',
  'Andhra Pradesh',
  'Madhya Pradesh',
  'Uttar Pradesh',
  'West Bengal',
  'Tamil Nadu',
  'Chhattisgarh',
  'Maharashtra',
  'Uttarakhand',
  'Lakshadweep',
  'Puducherry',
  'Chandigarh',
  'Jharkhand',
  'Karnataka',
  'Meghalaya',
  'Rajasthan',
  'Telangana',
  'Nagaland',
  'Haryana',
  'Manipur',
  'Mizoram',
  'Tripura',
  'Gujarat',
  'Sikkim',
  'Kerala',
  'Ladakh',
  'Odisha',
  'Punjab',
  'Assam',
  'Bihar',
  'Delhi',
  'Goa',
];

const STATE_ALIASES = [
  [/\b(?:andaman(?:\s*(?:&|and)\s*nicobar)?(?:\s*islands)?)\b/i, 'Andaman and Nicobar Islands'],
  [/\b(?:dadra(?:\s*(?:&|and)\s*nagar\s*haveli)?|daman(?:\s*(?:&|and)\s*diu)?)\b/i, 'Dadra and Nagar Haveli and Daman and Diu'],
  [/\b(?:jammu\s*(?:&|and)\s*kashmir|j\s*&\s*k|j\s+and\s+k)\b/i, 'Jammu and Kashmir'],
  [/\b(?:nct\s+of\s+delhi|new\s+delhi|delhi\s*ncr)\b/i, 'Delhi'],
  [/\b(?:pondicherry|puducherry)\b/i, 'Puducherry'],
  [/\b(?:orissa|odisha)\b/i, 'Odisha'],
  [/\b(?:uttaranchal|uttarakhand)\b/i, 'Uttarakhand'],
  [/\b(?:chattisgarh|chhattisgarh)\b/i, 'Chhattisgarh'],
];

const SHORT_CODE_TO_STATE = {
  AP: 'Andhra Pradesh',
  AR: 'Arunachal Pradesh',
  AS: 'Assam',
  BR: 'Bihar',
  CG: 'Chhattisgarh',
  CH: 'Chandigarh',
  DL: 'Delhi',
  GA: 'Goa',
  GJ: 'Gujarat',
  HP: 'Himachal Pradesh',
  HR: 'Haryana',
  JH: 'Jharkhand',
  JK: 'Jammu and Kashmir',
  KA: 'Karnataka',
  KL: 'Kerala',
  LA: 'Ladakh',
  MH: 'Maharashtra',
  ML: 'Meghalaya',
  MN: 'Manipur',
  MP: 'Madhya Pradesh',
  MZ: 'Mizoram',
  NL: 'Nagaland',
  OD: 'Odisha',
  OR: 'Odisha',
  PB: 'Punjab',
  PY: 'Puducherry',
  RJ: 'Rajasthan',
  SK: 'Sikkim',
  TN: 'Tamil Nadu',
  TR: 'Tripura',
  TS: 'Telangana',
  UK: 'Uttarakhand',
  UP: 'Uttar Pradesh',
  WB: 'West Bengal',
};

const CITY_TO_STATE = [
  [/\b(?:noida|greater\s*noida|ghaziabad|lucknow|kanpur|agra|meerut|varanasi|prayagraj|allahabad|bareilly|aligarh|moradabad|saharanpur|gorakhpur|firozabad|jhansi|muzaffarnagar|mathura|ayodhya|faizabad|rampur|shahjahanpur|hapur|bulandshahr|modinagar|unnao|jaunpur|barabanki)\b/i, 'Uttar Pradesh'],
  [/\b(?:mumbai|navi\s*mumbai|thane|pune|nagpur|nashik|aurangabad|chhatrapati\s*sambhajinagar|solapur|kolhapur|amravati|kalyan|dombivli|vasai|virar|pimpri|chinchwad|panvel)\b/i, 'Maharashtra'],
  [/\b(?:bengaluru|bangalore|mysuru|mysore|hubli|hubballi|dharwad|mangaluru|mangalore|belagavi|belgaum|kalaburagi|tumakuru|udupi)\b/i, 'Karnataka'],
  [/\b(?:gurugram|gurgaon|faridabad|panipat|karnal|ambala|hisar|rohtak|sonipat|bahadurgarh|panchkula|yamunanagar|rewari|bhiwani|sirsa)\b/i, 'Haryana'],
  [/\b(?:jaipur|jodhpur|udaipur|kota|bikaner|ajmer|bhilwara|alwar|sikar|bharatpur|pali)\b/i, 'Rajasthan'],
  [/\b(?:ahmedabad|surat|vadodara|baroda|rajkot|bhavnagar|jamnagar|gandhinagar|junagadh|anand|vapi|bharuch|navsari|mehsana)\b/i, 'Gujarat'],
  [/\b(?:hyderabad|secunderabad|warangal|nizamabad|karimnagar|khammam)\b/i, 'Telangana'],
  [/\b(?:visakhapatnam|vizag|vijayawada|guntur|nellore|kurnool|tirupati|rajahmundry|kakinada|anantapur)\b/i, 'Andhra Pradesh'],
  [/\b(?:chennai|coimbatore|madurai|tiruchirappalli|trichy|salem|tirunelveli|erode|vellore|thoothukudi|tiruppur|hosur)\b/i, 'Tamil Nadu'],
  [/\b(?:kolkata|calcutta|howrah|durgapur|siliguri|asansol|bardhaman|kharagpur|haldia)\b/i, 'West Bengal'],
  [/\b(?:bhopal|indore|gwalior|jabalpur|ujjain|sagar|dewas|satna|rewa|ratlam)\b/i, 'Madhya Pradesh'],
  [/\b(?:patna|gaya|bhagalpur|muzaffarpur|purnia|darbhanga|arrah|begusarai)\b/i, 'Bihar'],
  [/\b(?:ranchi|jamshedpur|dhanbad|bokaro|deoghar|hazaribagh)\b/i, 'Jharkhand'],
  [/\b(?:ludhiana|amritsar|jalandhar|patiala|bathinda|mohali|sas\s*nagar|pathankot|hoshiarpur|zirakpur)\b/i, 'Punjab'],
  [/\b(?:kochi|cochin|ernakulam|thiruvananthapuram|trivandrum|kozhikode|calicut|thrissur|kollam|kannur)\b/i, 'Kerala'],
  [/\b(?:bhubaneswar|cuttack|rourkela|brahmapur|sambalpur|puri)\b/i, 'Odisha'],
  [/\b(?:dehradun|haridwar|rishikesh|roorkee|haldwani|rudrapur|nainital|kashipur)\b/i, 'Uttarakhand'],
  [/\b(?:raipur|bhilai|durg|bilaspur|korba|raigarh)\b/i, 'Chhattisgarh'],
  [/\b(?:guwahati|silchar|dibrugarh|jorhat|tezpur)\b/i, 'Assam'],
  [/\b(?:shimla|solan|dharamshala|mandi|kullu|baddi)\b/i, 'Himachal Pradesh'],
  [/\b(?:srinagar|jammu|anantnag|baramulla)\b/i, 'Jammu and Kashmir'],
  [/\b(?:panaji|margao|vasco|mapusa)\b/i, 'Goa'],
  [/\b(?:chandigarh)\b/i, 'Chandigarh'],
  [/\b(?:delhi)\b/i, 'Delhi'],
];

function findStateInText(text) {
  const value = String(text || '').trim();
  if (!value) return '';

  const compactUpper = value.replace(/\./g, '').trim().toUpperCase();
  if (SHORT_CODE_TO_STATE[compactUpper]) {
    return SHORT_CODE_TO_STATE[compactUpper];
  }

  for (const [pattern, canonical] of STATE_ALIASES) {
    if (pattern.test(value)) return canonical;
  }

  for (const state of CANONICAL_STATES) {
    const escaped = state.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(value)) {
      return state;
    }
  }

  return '';
}

function findStateFromCityOrAddress(text) {
  const value = String(text || '').trim();
  if (!value) return '';
  const direct = findStateInText(value);
  if (direct) return direct;

  for (const [pattern, state] of CITY_TO_STATE) {
    if (pattern.test(value)) return state;
  }

  return '';
}

function findStateFromPincode(pincodeOrAddress) {
  const match = String(pincodeOrAddress || '').match(/\b([1-8]\d{5})\b/);
  if (!match) return '';
  const pin = match[1];
  const prefix2 = Number(pin.slice(0, 2));
  const prefix3 = Number(pin.slice(0, 3));

  if (prefix2 === 11) return 'Delhi';
  if (prefix2 === 12 || prefix2 === 13) return 'Haryana';
  if (prefix2 === 14 || prefix2 === 15) return 'Punjab';
  if (prefix3 === 160) return 'Chandigarh';
  if (prefix2 === 17) return 'Himachal Pradesh';
  if (prefix3 === 194) return 'Ladakh';
  if (prefix2 === 18 || prefix2 === 19) return 'Jammu and Kashmir';
  if ([20, 21, 22, 23, 25, 27, 28].includes(prefix2)) return 'Uttar Pradesh';
  if ([246, 248, 249, 263].includes(prefix3)) return 'Uttarakhand';
  if ([241, 242, 243, 244, 245, 247, 261].includes(prefix3)) return 'Uttar Pradesh';
  if (prefix2 >= 30 && prefix2 <= 34) return 'Rajasthan';
  if (prefix2 >= 36 && prefix2 <= 39) return 'Gujarat';
  if (prefix3 === 403) return 'Goa';
  if (prefix2 >= 40 && prefix2 <= 44) return 'Maharashtra';
  if (prefix2 >= 45 && prefix2 <= 48) return 'Madhya Pradesh';
  if (prefix2 === 49) return 'Chhattisgarh';
  if (prefix2 === 50) return 'Telangana';
  if (prefix2 >= 51 && prefix2 <= 53) return 'Andhra Pradesh';
  if (prefix2 >= 56 && prefix2 <= 59) return 'Karnataka';
  if (prefix3 === 605) return 'Puducherry';
  if (prefix2 >= 60 && prefix2 <= 64) return 'Tamil Nadu';
  if (prefix2 >= 67 && prefix2 <= 69) return 'Kerala';
  if (prefix3 === 737) return 'Sikkim';
  if (prefix2 >= 70 && prefix2 <= 74) return 'West Bengal';
  if (prefix2 >= 75 && prefix2 <= 77) return 'Odisha';
  if (prefix2 === 78) return 'Assam';
  if ([800, 801, 802, 803, 804, 805, 841, 842, 843, 844, 845, 846, 847, 848, 851, 852, 853, 854, 855].includes(prefix3)) return 'Bihar';
  if ([814, 815, 816, 825, 826, 827, 828, 829, 831, 832, 833, 834, 835].includes(prefix3)) return 'Jharkhand';

  return '';
}

function extractRawStateFromObject(input) {
  if (!input || typeof input !== 'object') return '';
  const direct = input.state || input.stateName || input.state_name || input.currentState || input.current_state || input.permanentState || input.permanent_state || input.residentState;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();

  const nestedCandidates = [
    input.address,
    input.permanentAddress,
    input.currentAddress,
    input.model?.address,
    input.data?.address,
    input.result?.address,
    input.poa,
  ];
  for (const candidate of nestedCandidates) {
    if (candidate && typeof candidate === 'object' && typeof candidate.state === 'string' && candidate.state.trim()) {
      return candidate.state.trim();
    }
  }
  return '';
}

function resolveIndianState({ rawState = '', address = '', city = '', pincode = '', rawAadhaar = null, sourcePayload = null } = {}) {
  const candidateStates = [
    rawState,
    extractRawStateFromObject(rawAadhaar),
    extractRawStateFromObject(sourcePayload),
  ];

  for (const candidate of candidateStates) {
    const cleaned = String(candidate || '').trim();
    if (!cleaned) continue;
    return findStateInText(cleaned) || cleaned;
  }

  const fromAddress = findStateFromCityOrAddress(address);
  if (fromAddress) return fromAddress;

  const fromCity = findStateFromCityOrAddress(city);
  if (fromCity) return fromCity;

  return findStateFromPincode(pincode) || findStateFromPincode(address) || '';
}

module.exports = {
  resolveIndianState,
};
