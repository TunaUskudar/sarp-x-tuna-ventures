// Funding news for the deal radar scanner: which searches to run, and how a headline becomes a deal.
// Nothing here touches the network; scan.mjs does the fetching.

// ---------------------------------------------------------------- what to search
// Google News returns at most 100 results per search, so volume comes from asking many narrow
// questions over short date windows. `every` is the window length in days: the core searches are
// busy enough to need short windows, the sector, region and outlet searches are not.
const core = (q) => ({ q, every: 3 });
const wide = (q) => ({ q, every: 8 });
const EARLY = '("pre-seed" OR "seed round" OR "seed funding" OR "seed")';
export const QUERIES = [
  // by round
  core('intitle:raises intitle:"pre-seed"'),
  core('intitle:raises intitle:seed'),
  core('intitle:raises "seed round"'),
  core('intitle:raises "seed funding"'),
  core('intitle:secures (intitle:seed OR intitle:"pre-seed")'),
  core('(intitle:closes OR intitle:lands OR intitle:bags OR intitle:nabs OR intitle:snags) (intitle:seed OR intitle:"pre-seed")'),
  core('intitle:raises intitle:"Series A"'),
  core('(intitle:secures OR intitle:closes OR intitle:lands) intitle:"Series A"'),
  core('"pre-seed round" OR "pre-seed funding" startup'),
  core('"emerges from stealth" OR "out of stealth" (funding OR seed OR raises)'),
  core('"oversubscribed" (seed OR "pre-seed") round'),
  core('"angel round" OR "angel funding" OR "angel investors" startup raises'),
  core('intitle:leads (intitle:seed OR intitle:"pre-seed" OR intitle:"Series A") round'),
  core('"Y Combinator" startup raises (seed OR "pre-seed")'),
  core('startup "raises" "million" "led by" (seed OR "pre-seed")'),
  // rounds still being raised, where an angel can still get in
  core('"in talks to raise" (seed OR "pre-seed" OR "Series A") startup'),
  core('("is raising" OR "looking to raise" OR "plans to raise" OR "seeks to raise") (seed OR "pre-seed") round startup'),
  core('intitle:"to raise" (intitle:seed OR intitle:"pre-seed" OR intitle:"Series A")'),
  core('"first close" (seed OR "pre-seed" OR "Series A") startup'),
  // by sector
  ...['AI', '"AI agents" OR agentic', 'fintech OR payments', 'healthtech OR "digital health"', 'biotech OR therapeutics', 'climate OR cleantech OR energy',
    'cybersecurity OR security', 'robotics OR drones', '"developer tools" OR devtools OR infrastructure', 'SaaS OR "B2B software"', 'crypto OR web3 OR stablecoin',
    'defense OR "defence tech"', 'space OR satellite', 'edtech', 'proptech OR "construction tech"', 'legaltech OR "legal AI"', 'insurtech', 'logistics OR "supply chain"',
    'agritech OR foodtech', 'gaming', 'semiconductor OR chip OR quantum', 'medtech OR "medical device"', 'mobility OR EV', 'marketplace OR "e-commerce"', '"HR tech" OR recruiting',
    'manufacturing OR industrial', 'consumer OR "D2C" OR creator',
  ].map((s) => wide(`intitle:raises ${EARLY} (${s})`)),
  // by region
  ...['London OR UK', 'Berlin OR Germany OR Munich', 'Paris OR France', 'Stockholm OR Helsinki OR Copenhagen OR Oslo', 'Amsterdam OR Netherlands OR Belgium', 'Spain OR Italy OR Portugal',
    'Switzerland OR Austria OR Poland', 'Estonia OR Lithuania OR Latvia OR Ukraine', 'Turkey OR Türkiye OR Istanbul', 'Israel OR "Tel Aviv"', 'India OR Bengaluru OR Mumbai',
    'Singapore OR Indonesia OR Vietnam OR Philippines', 'Japan OR Korea', 'UAE OR Dubai OR "Saudi Arabia" OR Egypt', 'Nigeria OR Kenya OR "South Africa" OR Ghana',
    'Brazil OR Mexico OR Colombia OR Argentina', 'Canada OR Toronto', 'Australia OR "New Zealand"', '"New York"', '"San Francisco" OR "Bay Area"', 'Boston OR Austin OR Seattle OR "Los Angeles"',
  ].map((s) => wide(`startup raises ${EARLY} (${s})`)),
  // by outlet
  ...['finsmes.com', 'techcrunch.com', 'eu-startups.com', 'tech.eu', 'sifted.eu', 'siliconcanals.com', 'techfundingnews.com', 'pulse2.com', 'thesaasnews.com', 'alleywatch.com',
    'inc42.com OR site:entrackr.com OR site:yourstory.com', 'techinasia.com OR site:e27.co', 'wamda.com OR site:techcabal.com OR site:disruptafrica.com', 'betakit.com OR site:startupdaily.net',
    'calcalistech.com OR site:geektime.com', 'webrazzi.com OR site:startups.watch', 'prnewswire.com', 'businesswire.com', 'globenewswire.com', 'venturebeat.com OR site:siliconangle.com',
    'geekwire.com OR site:builtin.com', 'fintech.global OR site:finextra.com', 'vcnewsdaily.com OR site:citybiz.co', 'uktech.news OR site:businesscloud.co.uk', 'axios.com OR site:fortune.com',
  ].map((s) => wide(`site:${s} (seed OR "pre-seed" OR "Series A") (raises OR secures OR closes OR funding)`)),
];

// Outlets whose own feeds carry a summary of each article, which says what the company does.
export const FEEDS = [
  ['TechCrunch', 'https://techcrunch.com/category/startups/feed/'],
  ['TechCrunch', 'https://techcrunch.com/category/venture/feed/'],
  ['Crunchbase News', 'https://news.crunchbase.com/feed/'],
  ['EU-Startups', 'https://www.eu-startups.com/feed/'],
  ['Tech.eu', 'https://tech.eu/feed/'],
  ['Silicon Canals', 'https://siliconcanals.com/feed/'],
  ['Tech Funding News', 'https://techfundingnews.com/feed/'],
  ['Pulse 2.0', 'https://pulse2.com/feed/'],
  ['AlleyWatch', 'https://www.alleywatch.com/feed/'],
  ['Entrackr', 'https://entrackr.com/rss.xml'],
  ['Inc42', 'https://inc42.com/feed/'],
  ['BetaKit', 'https://betakit.com/feed/'],
  ['Tech in Asia', 'https://www.techinasia.com/feed'],
  ['Wamda', 'https://www.wamda.com/feed'],
  ['TechCabal', 'https://techcabal.com/feed/'],
  ['FinSMEs', 'https://www.finsmes.com/feed'],
];

const ymd = (d) => d.toISOString().slice(0, 10);
// Every search to run to cover the last `days` days, as [label, url] pairs.
export function searches(days, now) {
  const out = [];
  for (const { q, every } of QUERIES) {
    for (let end = 0; end < days; end += every) {
      const after = ymd(new Date(now - Math.min(days, end + every) * 864e5 - 864e5));
      const before = ymd(new Date(now - end * 864e5 + 864e5));
      out.push(['Google News', 'https://news.google.com/rss/search?q=' + encodeURIComponent(`${q} after:${after} before:${before}`) + '&hl=en-US&gl=US&ceid=US:en']);
    }
  }
  return out;
}

// ---------------------------------------------------------------- reading a headline
const VERB = '(?:is in talks to raise|in talks to raise|is looking to raise|looking to raise|looks to raise|plans to raise|is planning to raise|aims to raise|seeks to raise|is seeking to raise|set to raise|is set to raise|is raising|to raise|has raised|raises|raised|raising|secures|secured|closes|closed|lands|landed|nabs|bags|bagged|snags|scores|banks|gets|receives|received|completes|announces|picks up|pulls in|brings in|hauls in|rakes in|locks in|wraps up|snaps up|nets|grabs|pockets|attracts|garners|scoops|collects|clinches|obtains|wins|emerges from stealth with|comes out of stealth with|exits stealth with|launches with|launches out of stealth with|debuts with)';
const COMPANY_FIRST = new RegExp(`^(.{2,90}?)\\s+${VERB}\\s+(.*)$`, 'i');
const INVESTOR_FIRST = /^(.{2,60}?)\s+(?:leads|led|co-leads|backs|backed|invests in|joins|doubles down on|bets on)\s+(.*)$/i;

const CUR = { $: 'USD', us$: 'USD', usd: 'USD', dollars: 'USD', a$: 'AUD', au$: 'AUD', c$: 'CAD', ca$: 'CAD', s$: 'SGD', '€': 'EUR', eur: 'EUR', euros: 'EUR',
  '£': 'GBP', gbp: 'GBP', pounds: 'GBP', '₹': 'INR', rs: 'INR', 'rs.': 'INR', inr: 'INR', chf: 'CHF', rmb: 'CNY', cny: 'CNY', yuan: 'CNY' };
const FX = { USD: 1, EUR: 1.08, GBP: 1.27, INR: 0.012, AUD: 0.66, CAD: 0.73, SGD: 0.75, CHF: 1.13, CNY: 0.14 };   // rough, only to compare sizes
const UNIT = { k: 1e3, thousand: 1e3, lakh: 1e5, lakhs: 1e5, m: 1e6, mn: 1e6, mm: 1e6, mio: 1e6, million: 1e6, cr: 1e7, crore: 1e7, crores: 1e7, b: 1e9, bn: 1e9, billion: 1e9 };
const UNITS = '(k|thousand|lakhs?|mn|mm|mio|million|m|crores?|cr|bn|billion|b)';
const MONEY_PREFIX = new RegExp(`(US\\$|AU?\\$|CA?\\$|S\\$|\\$|€|£|₹|Rs\\.?|INR|USD|EUR|GBP|CHF|RMB|CNY)\\s?(\\d[\\d.,]*)\\s?${UNITS}?(?![a-z])`, 'i');
const MONEY_SUFFIX = new RegExp(`(\\d[\\d.,]*)\\s?${UNITS}?\\s?(dollars|euros|pounds|yuan|USD|EUR|GBP|RMB)\\b`, 'i');
const number = (s) => Number(/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? s.replace(/,/g, '') : s.replace(/[.,]$/, '').replace(',', '.'));

function readMoney(text) {
  let m = text.match(MONEY_PREFIX), cur, num, unit;
  if (m) [cur, num, unit] = [m[1], m[2], m[3]];
  else if ((m = text.match(MONEY_SUFFIX))) [num, unit, cur] = [m[1], m[2], m[3]];
  else return null;
  const currency = CUR[cur.toLowerCase()];
  const amount = number(num) * (UNIT[(unit || '').toLowerCase()] || 1);
  if (!currency || !Number.isFinite(amount) || amount < 20e3) return null;
  return { amount: Math.round(amount), currency, usd: Math.round(amount * FX[currency]) };
}

// Investors whose name on a round means others will be chasing it.
const TOP = ['Andreessen Horowitz', 'a16z', 'Sequoia', 'Accel', 'Benchmark', 'Founders Fund', 'Y Combinator', 'YC', 'General Catalyst', 'Index Ventures', 'Lightspeed', 'Khosla', 'Greylock',
  'Kleiner Perkins', 'Bessemer', 'NEA', 'First Round', 'Initialized', 'Thrive Capital', 'Insight Partners', 'GV', 'Google Ventures', 'Balderton', 'Atomico', 'Seedcamp', 'Point Nine', 'LocalGlobe',
  'Creandum', 'Northzone', 'EQT Ventures', 'Speedinvest', 'Cherry Ventures', 'HV Capital', 'Earlybird', 'Peak XV', 'Blume', 'Antler', 'Pear VC', 'Floodgate', 'SV Angel', 'Lux Capital', '8VC',
  'Felicis', 'Craft Ventures', 'Coatue', 'Tiger Global', 'Redpoint', 'Menlo Ventures', 'Battery Ventures', 'IVP', 'Spark Capital', 'Union Square Ventures', 'USV', 'Foundation Capital', 'CRV',
  'Matrix Partners', 'Bain Capital Ventures', 'Norwest', 'Sapphire Ventures', 'Conviction', 'South Park Commons', 'Slow Ventures', 'BoxGroup', 'Lerer Hippeau', 'Precursor', 'Hustle Fund',
  '500 Global', 'Techstars', 'Entrepreneur First', 'Plug and Play', 'Kindred Capital', 'Project A', 'Partech', 'Kima Ventures', 'Alven', 'Eurazeo', 'Notion Capital', 'Octopus Ventures',
  'Molten', 'Lakestar', 'General Atlantic', 'SoftBank', 'NVIDIA', 'NVentures', 'OpenAI Startup Fund', 'Microsoft M12', 'M12', 'Salesforce Ventures', 'Stripe', 'Paradigm', 'Pantera',
  'Dragonfly', 'Multicoin', 'Polychain', 'Coinbase Ventures', 'Revo Capital', '212', 'Elad Gil', 'Nat Friedman', 'Naval Ravikant', 'Sam Altman', 'Peter Thiel', 'Reid Hoffman'];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const TOP_RE = new RegExp(`(?<![\\w-])(${TOP.map(esc).join('|')})(?![\\w])`, 'g');
const ALIAS = { YC: 'Y Combinator', USV: 'Union Square Ventures', 'Google Ventures': 'GV', a16z: 'Andreessen Horowitz' };
// One clean list: no "VC firm" prefixes, no alias beside the full name, no entry that repeats another.
export function tidyInvestors(text) {
  const all = String(text || '').split(/,\s*|\s+and\s+/).map((x) => x.replace(/^(?:the\s+)?(?:(?:VC|venture|investment|investor)\s+(?:firm|fund|capital)?\s*)+/i, '').replace(/^\S+['’]s\s+/, '').replace(/\s+(?:and others|among others)$/i, '').trim())
    .map((x) => ALIAS[x] || x).filter((x) => x.length > 1 && x.length <= 50);
  const kept = all.filter((x, i) => !all.some((y, j) => j !== i && (y.toLowerCase() === x.toLowerCase() ? j < i : y.toLowerCase().includes(x.toLowerCase()))));
  return kept.slice(0, 6).join(', ');
}
export const topInvestors = (text) => [...new Set(String(text).match(TOP_RE) || [])];

const SECTORS = [
  [/\bAI\b|\bA\.I\.|artificial intelligence|\bLLMs?\b|agentic|\bagents?\b|machine learning|GenAI|generative|copilot|chatbot/i, 'AI'],
  [/fintech|payments?|banking|neobank|lending|\bloans?\b|credit|wealth|stablecoin|treasury|accounting|\btax\b|invoic|expense|remittance|BNPL|trading|investing|prediction market/i, 'Fintech'],
  [/biotech|therapeutics|drug|pharma|genom|protein|oncology|longevity|biomanufactur|\bDNA\b|\bRNA\b|\bcell\b|\bgene\b|enzyme|microbiome|vaccine|antibod/i, 'Biotech'],
  [/health|medical|clinic|patient|\bcare\b|medtech|diagnos|mental|orthop|dialysis|blood|surger|surgic|cancer|tumou?r|hospital|dental|wellness|fitness|nurs|fertility|opioid/i, 'Health'],
  [/climate|carbon|energy|solar|battery|batteries|cleantech|sustainab|nuclear|fusion|recycl|geothermal|hydrogen|CO[₂2]\b|\bgrid\b|renewable|\bwind\b|emission|\bwaste\b|\bwater\b/i, 'Climate & energy'],
  [/cyber|security|fraud|identity|deepfake/i, 'Security'],
  [/robot|drone|autonomous|humanoid|physical AI/i, 'Robotics'],
  [/crypto|web3|blockchain|DeFi|token|on-?chain|Solana|Ethereum|Bitcoin/i, 'Crypto'],
  [/defen[cs]e|military|dual-use/i, 'Defense'],
  [/\bspace\b|satellite|orbital|launch vehicle|aerospace/i, 'Space'],
  [/edtech|education|e-?learning|online learning|tutor|students?\b|school/i, 'Education'],
  [/proptech|real estate|construction|housing|mortgage|home ?build|rental|landlord/i, 'Property'],
  [/legal|law firms?|lawyers?|compliance|regtech/i, 'Legal & compliance'],
  [/insur/i, 'Insurance'],
  [/logistics|supply chain|freight|shipping|warehouse|procurement|last-mile/i, 'Logistics'],
  [/agri|farm|food|restaurant|beverage|\btea\b|coffee|matcha|\beggs?\b|grocery|\bQSR\b|snack|dairy|\bmeat\b|nutrition|kitchen/i, 'Food & agri'],
  [/gaming|\bgames?\b|esports/i, 'Gaming'],
  [/chip|semiconductor|quantum|photonic|hardware|sensors?\b/i, 'Deep tech'],
  [/developer|devtool|infrastructure|cloud|open-source|open source|database|\bAPIs?\b|observability/i, 'Dev tools'],
  [/manufactur|factory|industrial|\bmetals?\b|mining|\bmaterials\b|3D print|steel|chemical/i, 'Industrial'],
  [/e-?commerce|retail|marketplace|shopping|fashion|beauty|skincare|fragrance|cosmetic|apparel|jewel|luxury/i, 'Commerce'],
  [/consumer|\bD2C\b|\bDTC\b|\bbrands?\b|social app|social network|creator|\bmedia\b|music|video|streaming|dating|sports?\b|travel/i, 'Consumer & media'],
  [/\bHR\b|recruit|hiring|workforce|payroll|talent/i, 'HR'],
  [/mobility|\bEVs?\b|automotive|electric vehicle|aviation|\brail(?:s|way)?\b|truck|fleet|eVTOL|aircraft/i, 'Mobility'],
  [/SaaS|software|B2B|enterprise|workflow|automation|productivity|sales|marketing|analytics/i, 'Software'],
];
// A company's own name often says what it does: "Wally Health", "Beacon Photonics", "Scry Bio".
const NAME_SECTORS = [
  [/\bAI$|\bAI\b|Intelligence$/, 'AI'],
  [/\b(?:Bio|Biosciences?|Biotech|Biologics|Therapeutics|Pharma|Genomics|Biomedical)\b/, 'Biotech'],
  [/\b(?:Health|Healthcare|Medical|Care|Diagnostics|Orthopaedics|Orthopedics|Med|Clinic)\b|Dx$/, 'Health'],
  [/\b(?:Robotics|Robots)\b/, 'Robotics'],
  [/\b(?:Semiconductors?|Photonics|Quantum|Microsystems)\b/, 'Deep tech'],
  [/\b(?:Foods?|Farms?|Agri|Agro|Kitchens?)\b/, 'Food & agri'],
  [/\b(?:Energy|Solar|Power|Carbon|Hydrogen|Climate)\b/, 'Climate & energy'],
  [/\b(?:Space|Aerospace|Orbital)\b/, 'Space'],
  [/\b(?:Security|Cyber)\b/, 'Security'],
  [/\b(?:Pay|Payments|Finance|Financial|Bank|Capital|Money)\b/, 'Fintech'],
  [/\b(?:Games|Gaming)\b/, 'Gaming'],
  [/\b(?:Legal|Law)\b/, 'Legal & compliance'],
  [/\b(?:Motors|Mobility|Aviation)\b/, 'Mobility'],
  [/\b(?:Metals|Materials|Manufacturing|Industries)\b/, 'Industrial'],
];
export function sectorsOf(text, name) {
  const found = SECTORS.filter(([re]) => re.test(String(text).replace(name, ''))).slice(0, 2).map(([, label]) => label);
  if (!found.length) { const hit = NAME_SECTORS.find(([re]) => re.test(name)); if (hit) found.push(hit[1]); }
  return found.join(', ');
}
const PLACES = { Indian: 'India', British: 'UK', UK: 'UK', German: 'Germany', French: 'France', Dutch: 'Netherlands', Swedish: 'Sweden', Israeli: 'Israel', Turkish: 'Turkey', Nigerian: 'Nigeria',
  Kenyan: 'Kenya', Egyptian: 'Egypt', Saudi: 'Saudi Arabia', Emirati: 'UAE', UAE: 'UAE', Singaporean: 'Singapore', Indonesian: 'Indonesia', Brazilian: 'Brazil', Mexican: 'Mexico', Canadian: 'Canada',
  Australian: 'Australia', Japanese: 'Japan', Korean: 'South Korea', Spanish: 'Spain', Italian: 'Italy', Swiss: 'Switzerland', Danish: 'Denmark', Finnish: 'Finland', Norwegian: 'Norway',
  Polish: 'Poland', Estonian: 'Estonia', Irish: 'Ireland', Belgian: 'Belgium', Austrian: 'Austria', Portuguese: 'Portugal', Czech: 'Czechia', Vietnamese: 'Vietnam', Pakistani: 'Pakistan',
  Filipino: 'Philippines', 'South African': 'South Africa', Ghanaian: 'Ghana', Colombian: 'Colombia', Chilean: 'Chile', Argentine: 'Argentina', Croatian: 'Croatia', Greek: 'Greece',
  Romanian: 'Romania', Ukrainian: 'Ukraine', Lithuanian: 'Lithuania', Latvian: 'Latvia', Bulgarian: 'Bulgaria', Hungarian: 'Hungary', Malaysian: 'Malaysia', Thai: 'Thailand' };
// US cities and states as headlines write them. A deal with one of these is a US deal.
// "US" alone is left out: "expands into the US" and "US$5M" are mostly said of companies from elsewhere.
const US_PLACES = { 'Silicon Valley': 'Silicon Valley', 'Bay Area': 'Bay Area',
  'San Francisco': 'San Francisco', SF: 'San Francisco', 'Palo Alto': 'Palo Alto', 'San Jose': 'San Jose', 'Menlo Park': 'Menlo Park', 'Mountain View': 'Mountain View', Oakland: 'Oakland',
  'New York': 'New York', NYC: 'New York', Brooklyn: 'New York', Manhattan: 'New York', Boston: 'Boston', 'Cambridge, MA': 'Boston', 'Los Angeles': 'Los Angeles', 'San Diego': 'San Diego',
  Seattle: 'Seattle', Austin: 'Austin', Dallas: 'Dallas', Houston: 'Houston', Chicago: 'Chicago', Miami: 'Miami', Atlanta: 'Atlanta', Denver: 'Denver', Boulder: 'Boulder', Philadelphia: 'Philadelphia',
  Pittsburgh: 'Pittsburgh', 'Washington, D.C.': 'Washington DC', 'Washington DC': 'Washington DC', 'D.C.': 'Washington DC', Baltimore: 'Baltimore', Detroit: 'Detroit', Minneapolis: 'Minneapolis',
  Nashville: 'Nashville', Raleigh: 'Raleigh', Durham: 'Durham', Charlotte: 'Charlotte', 'Salt Lake City': 'Salt Lake City', Phoenix: 'Phoenix', Portland: 'Portland', Columbus: 'Columbus',
  Cincinnati: 'Cincinnati', Cleveland: 'Cleveland', Indianapolis: 'Indianapolis', 'St. Louis': 'St. Louis', 'Kansas City': 'Kansas City', Tampa: 'Tampa', Orlando: 'Orlando', Sacramento: 'Sacramento',
  California: 'California', Texas: 'Texas', Florida: 'Florida', Massachusetts: 'Massachusetts', Colorado: 'Colorado', Utah: 'Utah', Ohio: 'Ohio', Michigan: 'Michigan', Virginia: 'Virginia',
  'North Carolina': 'North Carolina', Illinois: 'Illinois', Pennsylvania: 'Pennsylvania', Arizona: 'Arizona', Tennessee: 'Tennessee', Oregon: 'Oregon', Minnesota: 'Minnesota', Maryland: 'Maryland',
  'New Jersey': 'New Jersey', Connecticut: 'Connecticut', Wisconsin: 'Wisconsin' };
const US_NAMES = new Set([...Object.values(US_PLACES), 'United States']);
const rx = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Longest first, so "New York" wins over "York"; no \b after "U.S." because the dot ends it.
const PLACE_RE = new RegExp(`(?<![\\w-])(${[...Object.keys(US_PLACES), ...Object.keys(PLACES)].sort((x, y) => y.length - x.length).map(rx).join('|')})(?![\\w-])`);
// "US-based Acme" does say where the company is.
const placeOf = (word) => US_PLACES[word] || PLACES[word] || (/^(?:US|U\.S\.|USA|America)$/.test(word) ? 'United States' : '');

// Outlets that cover one part of the world. A deal seen only in these is from there.
const ABROAD = /Entrackr|Indian Startup|BW Disrupt|ET Entrepreneur|Economic Times|economictimes|YourStory|Inc42|Business Standard|Exchange4Media|Indian Retailer|SiliconIndia|Local Samosa|D2c Insider|Medical Buyer|VCCircle|Mint\b|Moneycontrol|UK Tech|UKTN|BusinessCloud|EU-Startups|Tech\.eu|Silicon Canals|Sifted|trendingtopics|The Recursive|Arageek|Wamda|jawlah|n24\.com\.tr|Webrazzi|LatamList|Contxto|Tech In Africa|Tech in Asia|Disrupt Africa|WeeTracker|TechCabal|Techpoint|TNGlobal|e27|DealStreetAsia|Startup Daily|SmartCompany|BetaKit|CTech|Calcalist|Geektime|36Kr|KrASIA|Bebeez|Maddyness|Gründerszene|Startbase|Silicon Republic|Irish Times|Business Post/i;
const AT_HOME = /citybiz|GeekWire|AlleyWatch|Built In|Technical\.ly|dot\.LA|Hypepotamus|Refresh Miami|Business Journal|bizjournals|Crain|Inno\b|NewsBreak|BostInno|Boston Globe|Austin American|Seattle Times|Chicago Tribune|SFGATE|San Francisco Chronicle|Denver Post|Purpose Jobs|Startland|Silicon Prairie|MedCity/i;
// 'US', 'Intl' or '' when nothing says: from the place in the headline, then the currency, then the outlets.
// A place this file does not know ("Boise-based") decides nothing: it may well be a US town.
const ABROAD_NAMES = new Set([...Object.values(PLACES), 'China', 'Europe', 'Africa', 'Asia', 'London', 'Berlin', 'Paris', 'Amsterdam', 'Stockholm', 'Helsinki', 'Copenhagen', 'Oslo', 'Madrid',
  'Barcelona', 'Lisbon', 'Milan', 'Munich', 'Zurich', 'Vienna', 'Warsaw', 'Tallinn', 'Dublin', 'Istanbul', 'Dubai', 'Riyadh', 'Cairo', 'Lagos', 'Nairobi', 'Bengaluru', 'Bangalore', 'Mumbai',
  'Delhi', 'New Delhi', 'Hyderabad', 'Chennai', 'Pune', 'Gurugram', 'Jaipur', 'Singapore', 'Jakarta', 'Tokyo', 'Seoul', 'Sydney', 'Melbourne', 'Toronto', 'Vancouver', 'Montreal', 'Tel Aviv',
  'Kyiv', 'Prague', 'Brussels', 'Hamburg', 'Manchester', 'Edinburgh', 'Bristol', 'Hong Kong', 'Shanghai', 'Beijing', 'Shenzhen', 'Taiwan', 'Sao Paulo', 'São Paulo', 'Mexico City', 'Bogota']);
export function regionOf(d) {
  if (US_NAMES.has(d.location)) return 'US';
  if (ABROAD_NAMES.has(d.location)) return 'Intl';
  if (d.amount && d.currency && d.currency !== 'USD') return 'Intl';
  const labels = (d.links || []).map((l) => l.label || '');
  const abroad = labels.some((x) => ABROAD.test(x)), home = labels.some((x) => AT_HOME.test(x));
  return abroad === home ? '' : home ? 'US' : 'Intl';
}

// Whether the round is still being raised ('open'), done ('closed'), or just announced ('').
const OPEN_RE = /\bin talks\b|\b(?:is|are|now|currently) raising\b|\b(?:looks?|looking|plans?|planning|aims?|set|seeks?|seeking|hopes?) to raise\b|\bto raise\b|\b(?:first|initial) close\b|\btowards? (?:a |an |its )?(?:[$€£₹]|Rs\b)|\bopens? (?:its |a )?(?:\S+ )?(?:seed|pre-?seed|series a|funding) round\b|\bfirst tranche\b/i;
const CLOSED_RE = /\boversubscribed\b|\bfinal close\b|\bcloses\b|\bclosed\b|\bcloses on\b|\bcompletes\b|\bwraps up\b/i;
export const openOf = (text) => (OPEN_RE.test(text) ? 'open' : CLOSED_RE.test(text) ? 'closed' : '');

// Places that appear as "Japan's ..." or "Amsterdam's ...".
const WHERE = new Set([...Object.keys(PLACES), ...Object.values(PLACES), 'China', 'US', 'U.S.', 'America', 'Europe', 'Africa', 'Asia', 'London', 'Berlin', 'Paris', 'Amsterdam', 'Stockholm', 'Helsinki',
  'Copenhagen', 'Oslo', 'Madrid', 'Barcelona', 'Lisbon', 'Milan', 'Munich', 'Zurich', 'Vienna', 'Warsaw', 'Tallinn', 'Dublin', 'Istanbul', 'Dubai', 'Riyadh', 'Cairo', 'Lagos', 'Nairobi',
  'Bengaluru', 'Bangalore', 'Mumbai', 'Delhi', 'Singapore', 'Jakarta', 'Tokyo', 'Seoul', 'Sydney', 'Melbourne', 'Toronto', 'Vancouver', 'Montreal', 'Boston', 'Austin', 'Seattle', 'Miami',
  'Chicago', 'Denver', 'Atlanta', 'NYC', 'SF', 'Brooklyn', 'Tel', ...Object.keys(US_PLACES).filter((x) => !/[ .,]/.test(x)), 'Kyiv', 'Prague', 'Brussels', 'Hamburg', 'Cambridge', 'Oxford', 'Manchester', 'Edinburgh', 'Bristol']);
const COMMON = /^(operator|owner|parent|unit|arm|subsidiary|spinoff|rival|team|founder|founders|maker|chief|scientist|engineer|investor|alumni|alum|veteran|veterans|duo|trio|brothers|sisters)$/i;
const GENERIC = /^(startup|start-up|platform|company|firm|app|maker|developer|provider|venture|spinout|spin-off|unicorn|lab|studio|player|builder|pioneer|leader|specialist|[a-z]{2,10}tech)$/i;
const NOT_A_NAME = /^(seed|pre-seed|angel|venture|series|funding|after|before|the|this|how|why|it|we|who|what|startup|startups|company|founder|founders|ceo|investors?|firm|fund|round|team|report|exclusive|breaking|update|here|these|new|former)$/i;
// Money raised that is not a startup round.
const NOT_A_ROUND = /\b(charity|campaign|fundraiser|donat\w+|non-?profit|church|election|senat\w+|congress\w*|candidate|gofundme|price target|dividend|guidance|outlook|forecast|stake|IPO|shares?|stock|notes|bonds?|credit facility|debt financing|loan|awareness|concerns?|questions?|fears?|doubts?|shortages?|drought|eyebrows|alarm|bar|stakes|rates?|prices?|tariffs?|victims|scholarship|auction|telethon|placement|offering|warrants|TSXV?|NASDAQ|NYSE|OTC|seed supply|seed bank|seed compan\w+|seeds)\b/i;
// "Seed" in the sporting sense.
const SPORT = /\b(No\.?\s?\d+\s+seed|#\d+\s+seed|top[- ]seed\w*|\d(st|nd|rd|th)[- ]seed|seed(ed|ing)\b|NCAA|NFL|NBA|UAAP|tournament|championship|playoffs?|bracket|volleyball|soccer|basketball|football|baseball|softball|hockey|tennis|golf|wrestling|lacrosse|Q-School|unbeaten|semifinals?|quarterfinals?|regionals?|postseason)\b/i;
const FUND_CLOSE = /\b(fund\s+[ivx\d]+|(first|second|third|new|debut|maiden|inaugural|flagship)\s+fund|closes?\s+[^,]*\bfund\b|for\s+[^,]*\bfund\b|fund\s+to\s+(back|invest))/i;
const CONTEXT = /\b(funding|round|seed|series|investment|financing|backed|led by|startup|investors?|venture|capital|stealth|valuation)\b/i;

// "London-based AI startup Acme Robotics (YC W25)" -> { name: "Acme Robotics", location: "London" }
function readName(raw) {
  let s = raw.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+(funding|news|update)?:$/i, '').replace(/^.*?:\s+/, '').replace(/,.*$/, '')
    .replace(/\s+(launches|unveils|emerges|debuts|exits|comes out|officially|has|just|quietly|today|now)\b.*$/i, '').trim();
  let location = '';
  const based = s.match(/([A-Z][\w.]*(?:[ -][A-Z][\w.]*){0,2})-based\b/);
  if (based) location = based[1].replace(/-/g, ' ');
  s = s.replace(/^.*\b[\w.]+-(based|backed|founded|led|born|focused|powered|native|inspired|funded|first)\s+/i, '');
  // "Japan's H2" names H2; "Woodaepo's operator" and "Google's ex-chief scientist" name nobody.
  const owner = s.match(/^.*?\b(\S+)['’]s\s+/);
  if (owner) {
    s = s.slice(owner[0].length);
    if (WHERE.has(owner[1])) location = location || PLACES[owner[1]] || owner[1];
    else if (!/[A-Z]/.test(s)) return null;
  }
  s = s.trim();
  let words = s.split(/\s+/);
  const lastGeneric = words.findLastIndex((w) => GENERIC.test(w));
  if (lastGeneric === words.length - 1) return null;                // "Croatian sports startup raises": no company named
  if (lastGeneric >= 0) words = words.slice(lastGeneric + 1);       // "Healthcare Startup Zoomedo" -> "Zoomedo"
  let start = words.length;
  while (start > 0 && /^[A-Z0-9][\w.&'’+-]*$/.test(words[start - 1])) start--;
  let name = (start < words.length ? words.slice(start) : words).join(' ').replace(/['’]s$/, '');
  // "Slovenian Sunrise Robotics" -> "Sunrise Robotics", in Slovenia
  const first = name.split(' ')[0];
  if (PLACES[first] && name.includes(' ')) { location = location || PLACES[first]; name = name.slice(first.length + 1); }
  if (/\s/.test(name) && !/[A-Z0-9]/.test(name)) return null;      // several plain lowercase words: a description, not a name
  if (COMMON.test(name) || /\b(funding|round|investment)\b/i.test(name)) return null;
  if (!name || name.length < 2 || name.length > 40 || name.split(' ').length > 4 || NOT_A_NAME.test(name) || /^\d+$/.test(name)) return null;
  return { name, location };
}

// A funding headline -> the deal it describes, or null when it is not one we can read.
export function parseHeadline(title) {
  const clean = String(title).replace(/\s+[-|–—]\s+[^-|–—]{2,45}$/, '').replace(/\s+/g, ' ').trim();   // drop the trailing "- Publisher"
  if (NOT_A_ROUND.test(clean) || FUND_CLOSE.test(clean) || SPORT.test(clean)) return null;
  const st = clean.match(/\b(pre-?seed|seed|angel|series\s+[a-k]\d?|growth round|late-stage)\b/i);
  let stage = '';
  if (st) { const s = st[1].toLowerCase(); stage = /pre/.test(s) ? 'Pre-seed' : /seed|angel/.test(s) ? 'Seed' : /series\s+a/.test(s) ? 'Series A' : 'Later'; }

  let who = null, rest = '', investors = '';
  // "After X, founder launches Y; AI startup Acme raises $11M": read the clause that has the raise.
  let main = clean.split(/;\s+/).findLast((x) => COMPANY_FIRST.test(x)) || clean;
  // "Backed by Plural and Relentless, Acme raises ..."
  const lede = main.match(/^(?:backed|led|funded|supported)\s+by\s+([^,]{2,80}),\s+/i);
  if (lede) { investors = lede[1]; main = main.slice(lede[0].length); }
  const a = main.match(COMPANY_FIRST);
  if (a) { who = readName(a[1]); rest = a[2]; }
  if (!who) {
    // "Accel leads $6M seed round for Acme", "a16z backs Acme's $5M seed"
    const b = main.match(INVESTOR_FIRST);
    if (!b) return null;
    const owner = b[2].match(/^(?:the\s+)?(.{2,50}?)['’]s?\s+(?=[$€£₹]|\d|seed|pre-?seed|series|oversubscribed)/i);
    const after = b[2].match(/\b(?:round|funding|investment|financing|raise|seed|series\s+[a-c])\s+(?:in|for|of|into)\s+(.{2,70})$/i);
    // "leads Katharos seed round for a recycling plant": the name sits right before the round
    const bare = !owner && b[2].match(/^([A-Z][\w.&-]*(?:\s+[A-Z][\w.&-]*){0,2})\s+(?=[$€£₹]|\d|seed\b|pre-?seed|series\s)/);
    const direct = !owner && !bare && !after && b[2].match(/^(.{2,50}?)\s+(?:in|with)\s+/);
    const raw = owner ? owner[1] : bare ? bare[1] : after ? after[1].replace(/\s+(to|as|that|which|for)\s.*$/, '') : direct ? direct[1] : '';
    who = raw && readName(raw);
    if (!who) return null;
    rest = b[2]; investors = b[1].replace(/^.*?:\s+/, '').replace(/\s+(founder|partner|ceo|co-founder)s?$/i, '').trim();
    if (investors.split(' ').length > 6) investors = '';
  }

  const money = readMoney(rest) || readMoney(clean);
  if (!money && (!stage || /\bbillion\b/i.test(clean))) return null;   // no amount and no round named
  if (!st && /\b(ventures|capital|partners|fund|angels|vc)$/i.test(who.name)) return null;       // an investor's own news
  if (!stage && !CONTEXT.test(clean)) return null;                  // "raises $2M" with nothing saying it is a round
  if (/\b(ventures|capital|partners|fund)$/i.test(who.name) && /\bfund\b/i.test(clean)) return null;   // an investor raising its own fund

  if (!investors) {
    const lead = clean.match(/\b(?:[Ll]ed [Bb]y|[Bb]acked [Bb]y|[Ss]eed from|Series [A-C] from|[Ff]unding from|[Rr]ound from|[Ii]nvestment from|[Bb]acking from)\s+([A-Z][^,.;:|]{2,60}?)(?=\s+(?:to|for|as|and|at|in|with|To|For|As|At|In|With)\s|[,.;:|]|$)/);
    if (lead) investors = lead[1].trim();
  }
  const top = topInvestors(clean);
  for (const t of top) if (!investors.includes(t)) investors = investors ? `${investors}, ${t}` : t;

  const usd = money ? money.usd : 0;
  // "Looking to raise a seed round? Here is how" is advice, not a company.
  if (/\?/.test(clean) || /^(?:looking|planning|want|how|why|what|when|where|ready|need|time|here|who|ways?|tips?|founders?|startups?)$/i.test(who.name)) return null;
  const place = clean.replace(who.name, '').match(PLACE_RE);      // not the "Boston" in "Boston Robotics"
  const location = who.location ? placeOf(who.location) || who.location : place ? placeOf(place[1]) : '';
  return {
    name: who.name, amount: money ? money.amount : 0, currency: money ? money.currency : 'USD', usd,
    stage: stage || (usd ? (usd <= 1.5e6 ? 'Pre-seed' : usd <= 6e6 ? 'Seed' : usd <= 30e6 ? 'Series A' : 'Later') : ''), stageInferred: !stage,
    investors: tidyInvestors(investors), tier: top.length ? 1 : 0,
    location, open: openOf(clean),
    sector: sectorsOf(clean, who.name),
  };
}
