/* Aircraft types, airlines, and where a flight goes. The feed gives codes only: "SIA321", "A359". */
const T = (s, l) => [s, l];
/** ICAO type → [name, length in metres] */
export const TYPES = {
  A19N: T('Airbus A319neo', 33.8),
  A20N: T('Airbus A320neo', 37.6),
  A21N: T('Airbus A321neo', 44.5),
  A306: T('Airbus A300-600', 54.1),
  A310: T('Airbus A310', 46.7),
  A318: T('Airbus A318', 31.4),
  A319: T('Airbus A319', 33.8),
  A320: T('Airbus A320', 37.6),
  A321: T('Airbus A321', 44.5),
  A332: T('Airbus A330-200', 58.8),
  A333: T('Airbus A330-300', 63.7),
  A338: T('Airbus A330-800neo', 58.8),
  A339: T('Airbus A330-900neo', 63.7),
  A343: T('Airbus A340-300', 63.7),
  A346: T('Airbus A340-600', 75.4),
  A359: T('Airbus A350-900', 66.8),
  A35K: T('Airbus A350-1000', 73.8),
  A388: T('Airbus A380-800', 72.7),
  A400: T('Airbus A400M', 45.1),
  BCS1: T('Airbus A220-100', 35.0),
  BCS3: T('Airbus A220-300', 38.7),
  B37M: T('Boeing 737 MAX 7', 35.6),
  B38M: T('Boeing 737 MAX 8', 39.5),
  B39M: T('Boeing 737 MAX 9', 42.2),
  B3XM: T('Boeing 737 MAX 10', 43.8),
  B734: T('Boeing 737-400', 36.4),
  B735: T('Boeing 737-500', 31.0),
  B736: T('Boeing 737-600', 31.2),
  B737: T('Boeing 737-700', 33.6),
  B738: T('Boeing 737-800', 39.5),
  B739: T('Boeing 737-900', 42.1),
  B744: T('Boeing 747-400', 70.7),
  B748: T('Boeing 747-8', 76.3),
  B752: T('Boeing 757-200', 47.3),
  B753: T('Boeing 757-300', 54.5),
  B762: T('Boeing 767-200', 48.5),
  B763: T('Boeing 767-300', 54.9),
  B764: T('Boeing 767-400', 61.4),
  B772: T('Boeing 777-200', 63.7),
  B77L: T('Boeing 777-200LR/F', 63.7),
  B773: T('Boeing 777-300', 73.9),
  B77W: T('Boeing 777-300ER', 73.9),
  B778: T('Boeing 777-8', 70.9),
  B779: T('Boeing 777-9', 76.7),
  B788: T('Boeing 787-8', 56.7),
  B789: T('Boeing 787-9', 62.8),
  B78X: T('Boeing 787-10', 68.3),
  E135: T('Embraer ERJ-135', 26.3),
  E145: T('Embraer ERJ-145', 29.9),
  E170: T('Embraer E170', 29.9),
  E75L: T('Embraer E175', 31.7),
  E75S: T('Embraer E175', 31.7),
  E190: T('Embraer E190', 36.2),
  E195: T('Embraer E195', 38.7),
  E290: T('Embraer E190-E2', 36.3),
  E295: T('Embraer E195-E2', 41.5),
  CRJ2: T('Bombardier CRJ200', 26.8),
  CRJ7: T('Bombardier CRJ700', 32.5),
  CRJ9: T('Bombardier CRJ900', 36.4),
  CRJX: T('Bombardier CRJ1000', 39.1),
  AT43: T('ATR 42', 22.7),
  AT45: T('ATR 42-500', 22.7),
  AT46: T('ATR 42-600', 22.7),
  AT72: T('ATR 72', 27.2),
  AT75: T('ATR 72-500', 27.2),
  AT76: T('ATR 72-600', 27.2),
  DH8A: T('Dash 8-100', 22.3),
  DH8C: T('Dash 8-300', 25.7),
  DH8D: T('Dash 8 Q400', 32.8),
  C919: T('COMAC C919', 38.9),
  AJ27: T('COMAC C909', 33.5),
  SU95: T('Sukhoi Superjet 100', 29.9),
  MD11: T('McDonnell Douglas MD-11', 61.6),
  F100: T('Fokker 100', 35.5),
  F70: T('Fokker 70', 30.9),
  SF34: T('Saab 340', 19.7),
  C130: T('Lockheed C-130', 29.8),
  C30J: T('Lockheed C-130J', 29.8),
  C17: T('Boeing C-17', 53.0),
  GLF4: T('Gulfstream IV', 26.9),
  GLF5: T('Gulfstream V', 29.4),
  GLF6: T('Gulfstream G650', 30.4),
  GL5T: T('Bombardier Global 5000', 29.5),
  GLEX: T('Bombardier Global Express', 30.3),
  GL7T: T('Bombardier Global 7500', 33.8),
  CL30: T('Challenger 300', 20.9),
  CL35: T('Challenger 350', 20.9),
  CL60: T('Challenger 600', 20.9),
  F2TH: T('Dassault Falcon 2000', 20.2),
  F900: T('Dassault Falcon 900', 20.2),
  FA7X: T('Dassault Falcon 7X', 23.2),
  FA8X: T('Dassault Falcon 8X', 24.5),
  E35L: T('Embraer Legacy 600', 26.3),
  E55P: T('Embraer Phenom 300', 15.9),
  E50P: T('Embraer Phenom 100', 12.8),
  C25A: T('Cessna Citation CJ2', 14.5),
  C25B: T('Cessna Citation CJ3', 15.6),
  C56X: T('Cessna Citation Excel', 16.0),
  C68A: T('Cessna Citation Latitude', 19.0),
  C680: T('Cessna Citation Sovereign', 19.4),
  LJ45: T('Learjet 45', 17.6),
  LJ60: T('Learjet 60', 17.9),
  HDJT: T('HondaJet', 13.0),
  PC24: T('Pilatus PC-24', 16.8),
  PC12: T('Pilatus PC-12', 14.4),
  B350: T('Beechcraft King Air 350', 14.2),
  BE20: T('Beechcraft King Air 200', 13.4),
  C208: T('Cessna 208 Caravan', 12.7),
  TBM9: T('Daher TBM 900', 10.7),
  DHC6: T('DHC-6 Twin Otter', 15.8),
  C150: T('Cessna 150', 7.3),
  C152: T('Cessna 152', 7.3),
  C172: T('Cessna 172', 8.3),
  C182: T('Cessna 182', 8.8),
  C206: T('Cessna 206', 8.6),
  P28A: T('Piper PA-28', 7.3),
  PA32: T('Piper PA-32', 8.4),
  PA34: T('Piper Seneca', 8.7),
  SR20: T('Cirrus SR20', 7.9),
  SR22: T('Cirrus SR22', 7.9),
  S22T: T('Cirrus SR22T', 7.9),
  DA40: T('Diamond DA40', 8.1),
  DA42: T('Diamond DA42', 8.6),
  DA62: T('Diamond DA62', 9.2),
  BE36: T('Beechcraft Bonanza', 8.4),
  M20P: T('Mooney M20', 7.6),
  DR40: T('Robin DR400', 7.0),
  A109: T('Leonardo A109', 11.4),
  A139: T('Leonardo AW139', 13.8),
  A169: T('Leonardo AW169', 12.2),
  A189: T('Leonardo AW189', 14.6),
  AS50: T('Airbus H125', 10.9),
  AS65: T('Airbus Dauphin', 11.6),
  B06: T('Bell 206', 9.5),
  B407: T('Bell 407', 10.6),
  B412: T('Bell 412', 12.9),
  B429: T('Bell 429', 11.7),
  EC20: T('Airbus H120', 9.6),
  EC30: T('Airbus H130', 10.7),
  EC35: T('Airbus H135', 10.2),
  EC45: T('Airbus H145', 11.7),
  EC55: T('Airbus H155', 12.7),
  EC75: T('Airbus H175', 15.7),
  H60: T('Sikorsky Black Hawk', 15.3),
  R22: T('Robinson R22', 7.2),
  R44: T('Robinson R44', 9.0),
  R66: T('Robinson R66', 9.0),
  S76: T('Sikorsky S-76', 13.2),
  S92: T('Sikorsky S-92', 17.1),
  H47: T('Boeing Chinook', 15.5),
};
const SHORT =
  'A109 A139 A169 A189 AS50 AS65 B06 B407 B412 B429 EC20 EC30 EC35 EC45 EC55 EC75 H60 R22 R44 R66 S76 S92 H47 AS32 AS55 A119 GAZL MD52 EN28'.split(
    ' ',
  );
/** what to draw it as: jet, light or heli, and how long it is */
export function shape(a) {
  const t = TYPES[a.type],
    heli = a.cat === 'A7' || SHORT.includes(a.type),
    L = t
      ? t[1]
      : { A1: 9, A2: 18, A3: 38, A4: 48, A5: 66, A6: 18, A7: 12, B1: 8, B4: 6, B6: 2 }[a.cat] || 34;
  return { kind: heli ? 'heli' : L < 14.6 ? 'light' : 'jet', L };
}
export const typeName = (a) =>
  TYPES[a.type]
    ? TYPES[a.type][0]
    : a.type ||
      { A1: 'Light aircraft', A7: 'Helicopter', B1: 'Glider', B2: 'Balloon', B4: 'Ultralight', B6: 'Drone' }[
        a.cat
      ] ||
      'Unknown type';

/* ICAO code (3 letters), IATA code (2 characters, or -- when it has none of its own), name */
const AIR = `AALAAAmerican Airlines|AAROZAsiana Airlines|ABYG9Air Arabia|ACAACAir Canada|AEAUXAir Europa|AEEA3Aegean Airlines|AFLSUAeroflot|AFRAFAir France|AICAIAir India|AIQFDThai AirAsia|AMXAMAeromexico|ANANHAll Nippon Airways|ANZNZAir New Zealand|ARGARAerolineas Argentinas|ASAASAlaska Airlines|AUAOSAustrian Airlines|AVAAVAvianca|AWQQZIndonesia AirAsia|AXMAKAirAsia|AZUADAzul|BAWBABritish Airways|BELSNBrussels Airlines|BKPPGBangkok Airways|BOX3SAeroLogic|BTIBTairBaltic|CALCIChina Airlines|CCACAAir China|CEB5JCebu Pacific|CESMUChina Eastern|CFGDECondor|CHHHUHainan Airlines|CKSK4Kalitta Air|CLXCVCargolux|CPACXCathay Pacific|CSC3USichuan Airlines|CSHFMShanghai Airlines|CSNCZChina Southern|CSZZHShenzhen Airlines|CTNOUCroatia Airlines|CTVQGCitilink|CXAMFXiamen Airlines|DAHAHAir Algerie|DALDLDelta Air Lines|DHKD0DHL Air UK|DLAENAir Dolomiti|DLHLHLufthansa|EINEIAer Lingus|EJA--NetJets|EJUECeasyJet Europe|ELYLYEl Al|ETDEYEtihad Airways|ETHETEthiopian Airlines|EVABREVA Air|EWGEWEurowings|EXSLSJet2|EZSDSeasyJet Switzerland|EZYU2easyJet|FDBFZflydubai|FDXFXFedEx|FFTF9Frontier Airlines|FINAYFinnair|GEC--Lufthansa Cargo|GFAGFGulf Air|GIAGAGaruda Indonesia|GLOG3Gol|GTI5YAtlas Air|HKEUOHK Express|HVNVNVietnam Airlines|IBEIBIberia|IBS--Iberia Express|ICEFIIcelandair|IGO6EIndiGo|ITYAZITA Airways|JALJLJapan Airlines|JBUB6JetBlue|JSTJQJetstar|JJA7CJeju Air|JNALJJin Air|KACKUKuwait Airways|KALKEKorean Air|KLMKLKLM|KQAKQKenya Airways|LANLALATAM|LNIJTLion Air|LOGLMLoganair|LOTLOLOT Polish Airlines|MASMHMalaysia Airlines|MEAMEMiddle East Airlines|MSRMSEgyptAir|MXDODBatik Air Malaysia|BTKIDBatik Air|NAXDYNorwegian|NOZDYNorwegian|NKSNKSpirit Airlines|OMAWYOman Air|PACPOPolar Air Cargo|PALPRPhilippine Airlines|PGTPCPegasus Airlines|PIAPKPakistan International|QFAQFQantas|QTRQRQatar Airways|RAMATRoyal Air Maroc|RBABIRoyal Brunei|RJARJRoyal Jordanian|RYRFRRyanair|SASSKScandinavian Airlines|SEJSGSpiceJet|SIASQSingapore Airlines|SKWOOSkyWest|SVASVSaudia|SWAWNSouthwest Airlines|SWRLXSwiss|TAMLALATAM Brasil|TAPTPTAP Air Portugal|TARTUTunisair|TGWTRScoot|THATGThai Airways|THYTKTurkish Airlines|THTTNAir Tahiti Nui|TOMBYTUI Airways|TRAHVTransavia|TVFTOTransavia France|TVSQSSmartwings|TUAT5Turkmenistan Airlines|UAEEKEmirates|UALUAUnited Airlines|UPS5XUPS Airlines|UZBHYUzbekistan Airways|VIRVSVirgin Atlantic|VJCVJVietJet Air|VLGVYVueling|VOEV7Volotea|VOZVAVirgin Australia|WJAWSWestJet|WIFWFWideroe|WZZW6Wizz Air|WMTW4Wizz Air Malta|WUKW9Wizz Air UK|XAXD7AirAsia X`;
export const AIRLINES = Object.fromEntries(
  AIR.split('|').map((s) => [
    s.slice(0, 3),
    { iata: s.slice(3, 5) === '--' ? '' : s.slice(3, 5), name: s.slice(5) },
  ]),
);
const firm = (a) => (/^[A-Z]{3}\d/.test(a.call) ? AIRLINES[a.call.slice(0, 3)] : null) || null;
export const airline = (a) => (firm(a) ? firm(a).name : '');
/** the number on the ticket, SQ321 for SIA321. Callsigns that end in letters are not flight numbers, so those get none */
export const flightNo = (a) => {
  const f = firm(a),
    m = /^[A-Z]{3}0*(\d{1,4})$/.exec(a.call);
  return f && f.iata && m ? f.iata + m[1] : '';
};

/** Where a flight number usually goes. Two open lists, both readable from a web page, matched by callsign: it can be missing or out of date. */
export function createRoutes({
  get = (u) => fetch(u, { signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined }),
} = {}) {
  const seen = new Map(),
    num = (v) => (v === null || v === '' || !Number.isFinite(+v) ? null : +v),
    port = (p) => {
      const lat = num(p.lat ?? p.latitude),
        lon = num(p.lon ?? p.longitude);
      return lat === null || lon === null
        ? null
        : {
            code: String(p.iata || p.iata_code || p.icao || p.icao_code || '').slice(0, 4),
            name: String(p.name || '').slice(0, 80),
            city: String(p.location || p.municipality || p.name || '').slice(0, 60),
            ll: [lon, lat],
          };
    };
  async function ask(call) {
    let reached = false;
    const json = async (u) => {
      try {
        const r = await get(u);
        reached = true;
        return r.ok ? await r.json() : null;
      } catch (e) {
        return null;
      }
    };
    const v = await json(`https://vrs-standing-data.adsb.lol/routes/${call.slice(0, 2)}/${call}.json`),
      l = v && Array.isArray(v._airports) ? v._airports.map(port) : [];
    if (l.length > 1 && l.every(Boolean)) return { airports: l, by: 'adsb.lol' };
    const d = await json(`https://api.adsbdb.com/v0/callsign/${call}`),
      f = d && d.response && d.response.flightroute;
    if (f && f.origin && f.destination) {
      const q = [f.origin, f.midpoint, f.destination].filter(Boolean).map(port);
      if (q.every(Boolean))
        return { airports: q, by: 'adsbdb', airline: f.airline && String(f.airline.name || '').slice(0, 60) };
    }
    if (!reached) throw new Error('offline');
    return null;
  }
  return (call) => {
    if (!/^[A-Z]{3}\d[A-Z0-9]{0,4}$/.test(call)) return Promise.resolve(null);
    if (!seen.has(call)) {
      const p = ask(call);
      seen.set(call, p);
      p.catch(() => seen.delete(call));
      if (seen.size > 300) seen.delete(seen.keys().next().value);
    }
    return seen.get(call);
  };
}
