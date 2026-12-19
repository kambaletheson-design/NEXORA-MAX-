/**
 * East African Community (EAC) Structured Location Database & Routing Helpers.
 *
 * Covers all 8 EAC partner countries with accurate administrative divisions:
 * - Tanzania (TZ): 26 Mainland regions + 5 Zanzibar regions = 31 official regions
 * - Kenya (KE): 47 official counties
 * - Uganda (UG): 4 regions with real cities/districts
 * - Rwanda (RW): 5 provinces with all 30 official districts
 * - Burundi (BI): 5 official reformed provinces with major districts/communes
 * - Democratic Republic of Congo (CD): 26 official provinces
 * - South Sudan (SS): 10 states + 3 administrative areas
 * - Somalia (SO): 18 administrative regions (incl. Banadir / Mogadishu)
 *
 * Extensible: additional African countries or missing towns/wards can be added
 * dynamically via Firestore `location_overrides` or entered manually on shipments.
 */

export type EacCountryCode = 'TZ' | 'KE' | 'UG' | 'RW' | 'BI' | 'CD' | 'SS' | 'SO';

export type DeliveryScopeType =
  | 'same_city'
  | 'same_region'
  | 'inter_district'
  | 'inter_regional'
  | 'cross_border'
  | 'international';

export interface StructuredLocation {
  countryCode: string; // ISO-2 uppercase (e.g. 'TZ', 'KE', or future African country)
  countryName: string;
  region: string; // Region / Province / County / State
  district?: string; // District / Sub-County / Commune / Municipality
  city?: string; // City / Town / Urban center
  ward?: string; // Ward / Local area / Neighborhood (optional)
  street?: string; // Street / Building / Landmark / Specific drop-off
  isManualEntry?: boolean;
  lat?: number;
  lng?: number;
}

export interface LocationDistrictData {
  name: string;
  cities?: string[];
  areas?: string[];
}

export interface LocationRegionData {
  name: string;
  subGroup?: string; // e.g. 'Mainland' | 'Zanzibar' | 'Central' etc.
  capital?: string;
  lat?: number;
  lng?: number;
  districts: LocationDistrictData[];
}

export interface AdminLevelLabels {
  region: { en: string; sw: string; fr: string };
  district: { en: string; sw: string; fr: string };
  city: { en: string; sw: string; fr: string };
  ward: { en: string; sw: string; fr: string };
}

export interface LocationCountryConfig {
  code: string;
  name: string;
  nativeNames: { en: string; sw: string; fr: string };
  isEacPartner: boolean;
  dialCode: string;
  currency: string;
  active: boolean;
  centerLat: number;
  centerLng: number;
  adminLabels: AdminLevelLabels;
  regions: LocationRegionData[];
}

export interface CustomLocationOverride {
  id: string;
  countryCode: string;
  countryName?: string;
  region: string;
  district?: string;
  city?: string;
  ward?: string;
  lat?: number;
  lng?: number;
  active: boolean;
}

export interface LogisticsHubCandidate {
  id: string;
  name: string;
  code: string;
  countryCode: string;
  countryName: string;
  region: string;
  district?: string;
  city: string;
  address?: string;
  hubType: 'local_depot' | 'regional_hub' | 'border_gateway' | 'port_hub' | 'airport_hub';
  active: boolean;
  lat?: number;
  lng?: number;
  supportedCorridors?: string[];
}

export interface HubSuggestionResult {
  hub: LogisticsHubCandidate;
  reason: string;
  score: number;
}

export const DELIVERY_SCOPE_TYPES: DeliveryScopeType[] = [
  'same_city',
  'same_region',
  'inter_district',
  'inter_regional',
  'cross_border',
  'international',
];

export const EAC_COUNTRY_CODES: EacCountryCode[] = ['TZ', 'KE', 'UG', 'RW', 'BI', 'CD', 'SS', 'SO'];

const DEFAULT_ADMIN_LABELS_TZ: AdminLevelLabels = {
  region: { en: 'Region', sw: 'Mkoa', fr: 'Région' },
  district: { en: 'District / Council', sw: 'Wilaya / Halmashauri', fr: 'District' },
  city: { en: 'City / Town', sw: 'Jiji / Mji', fr: 'Ville' },
  ward: { en: 'Ward / Local Area', sw: 'Kata / Mtaa', fr: 'Quartier' },
};

const DEFAULT_ADMIN_LABELS_KE: AdminLevelLabels = {
  region: { en: 'County', sw: 'Kaunti', fr: 'Comté' },
  district: { en: 'Sub-County / Constituency', sw: 'Kaunti Ndogo', fr: 'Sous-comté' },
  city: { en: 'City / Town', sw: 'Jiji / Mji', fr: 'Ville' },
  ward: { en: 'Ward / Estate', sw: 'Wadi / Mtaa', fr: 'Quartier' },
};

const DEFAULT_ADMIN_LABELS_UG: AdminLevelLabels = {
  region: { en: 'Region', sw: 'Kanda', fr: 'Région' },
  district: { en: 'District / City', sw: 'Wilaya / Jiji', fr: 'District / Ville' },
  city: { en: 'Town / Division', sw: 'Mji / Tarafa', fr: 'Ville / Division' },
  ward: { en: 'Parish / Local Area', sw: 'Eneo / Mtaa', fr: 'Paroisse / Quartier' },
};

const DEFAULT_ADMIN_LABELS_RW: AdminLevelLabels = {
  region: { en: 'Province / City', sw: 'Mkoa / Jiji', fr: 'Province / Ville' },
  district: { en: 'District', sw: 'Wilaya', fr: 'District' },
  city: { en: 'Sector / Town', sw: 'Sekta / Mji', fr: 'Secteur / Ville' },
  ward: { en: 'Cell / Local Area', sw: 'Eneo / Mtaa', fr: 'Cellule / Quartier' },
};

const DEFAULT_ADMIN_LABELS_BI: AdminLevelLabels = {
  region: { en: 'Province', sw: 'Mkoa', fr: 'Province' },
  district: { en: 'Commune / District', sw: 'Wilaya / Komini', fr: 'Commune' },
  city: { en: 'City / Town', sw: 'Jiji / Mji', fr: 'Ville' },
  ward: { en: 'Zone / Quarter', sw: 'Eneo / Mtaa', fr: 'Zone / Quartier' },
};

const DEFAULT_ADMIN_LABELS_CD: AdminLevelLabels = {
  region: { en: 'Province', sw: 'Mkoa', fr: 'Province' },
  district: { en: 'City / Territory', sw: 'Jiji / Wilaya', fr: 'Ville / Territoire' },
  city: { en: 'Commune / Town', sw: 'Komini / Mji', fr: 'Commune / Ville' },
  ward: { en: 'Quarter / Avenue', sw: 'Mtaa', fr: 'Quartier / Avenue' },
};

const DEFAULT_ADMIN_LABELS_SS: AdminLevelLabels = {
  region: { en: 'State / Admin Area', sw: 'Jimbo', fr: 'État / Zone' },
  district: { en: 'County', sw: 'Kaunti', fr: 'Comté' },
  city: { en: 'City / Town', sw: 'Jiji / Mji', fr: 'Ville' },
  ward: { en: 'Payam / Local Area', sw: 'Eneo / Mtaa', fr: 'Quartier' },
};

const DEFAULT_ADMIN_LABELS_SO: AdminLevelLabels = {
  region: { en: 'Region', sw: 'Mkoa', fr: 'Région' },
  district: { en: 'District', sw: 'Wilaya', fr: 'District' },
  city: { en: 'City / Town', sw: 'Jiji / Mji', fr: 'Ville' },
  ward: { en: 'Neighborhood / Village', sw: 'Mtaa / Kijiji', fr: 'Quartier / Village' },
};

// ---------------------------------------------------------------------------
// 1. TANZANIA (26 Mainland + 5 Zanzibar = 31 Official Regions)
// ---------------------------------------------------------------------------
const TANZANIA_REGIONS: LocationRegionData[] = [
  // Mainland (26)
  {
    name: 'Arusha',
    subGroup: 'Mainland',
    capital: 'Arusha',
    lat: -3.3869,
    lng: 36.683,
    districts: [
      { name: 'Arusha City', cities: ['Arusha'], areas: ['Kaloleni', 'Kijenge', 'Sakina', 'Njiro', 'Sekei', 'Unga Limited', 'Central CBD'] },
      { name: 'Arusha District', cities: ['Ngaramtoni', 'Usa River'], areas: ['Oljoro', 'Mateves'] },
      { name: 'Karatu', cities: ['Karatu'], areas: ['Rhotia', 'Mbulumbulu'] },
      { name: 'Longido', cities: ['Longido', 'Namanga'], areas: ['Namanga Border'] },
      { name: 'Meru', cities: ['Usa River', 'Tengeru'], areas: ['Leganga', 'Poli'] },
      { name: 'Monduli', cities: ['Monduli', 'Mto wa Mbu'], areas: ['Makuyuni'] },
      { name: 'Ngorongoro', cities: ['Loliondo', 'Wasso'] },
    ],
  },
  {
    name: 'Dar es Salaam',
    subGroup: 'Mainland',
    capital: 'Dar es Salaam',
    lat: -6.8161,
    lng: 39.2804,
    districts: [
      {
        name: 'Ilala',
        cities: ['Dar es Salaam'],
        areas: ['Kariakoo', 'Posta / CBD', 'Upanga', 'Buguruni', 'Tabata', 'Segerea', 'Ukonga', 'Gongo la Mboto', 'Kivukoni', 'Pugu', 'Chanika'],
      },
      {
        name: 'Kinondoni',
        cities: ['Dar es Salaam'],
        areas: ['Mwenge', 'Mikocheni', 'Msasani', 'Masaki', 'Oysterbay', 'Mwananyamala', 'Kijitonyama', 'Tandale', 'Kawe', 'Mbezi Beach', 'Bunju', 'Tegeta'],
      },
      {
        name: 'Temeke',
        cities: ['Dar es Salaam'],
        areas: ['Mbagala', 'Mbagala Rangi Tatu', 'Tandika', 'Keko', 'Chang\'ombe', 'Kurasini', 'Temeke', 'Yombo Vituka', 'Chamazi', 'Toangoma', 'Kijichi'],
      },
      {
        name: 'Ubungo',
        cities: ['Dar es Salaam'],
        areas: ['Ubungo', 'Sinza', 'Manzese', 'Kimara', 'Mbezi Luis', 'Goba', 'Kibamba', 'Mabibo', 'Makuburi'],
      },
      {
        name: 'Kigamboni',
        cities: ['Dar es Salaam'],
        areas: ['Kigamboni', 'Ferry', 'Kibada', 'Tungi', 'Mji Mwema', 'Vijibweni', 'Somangila', 'Kimbiji'],
      },
    ],
  },
  {
    name: 'Dodoma',
    subGroup: 'Mainland',
    capital: 'Dodoma',
    lat: -6.163,
    lng: 35.7516,
    districts: [
      { name: 'Dodoma City', cities: ['Dodoma'], areas: ['CBD', 'Nzuguni', 'Ipagala', 'Nkuhungu', 'Kikuyu', 'Area C', 'Area D', 'Chamwino'] },
      { name: 'Bahi', cities: ['Bahi'] },
      { name: 'Chamwino', cities: ['Chamwino', 'Mvumi'] },
      { name: 'Chemba', cities: ['Chemba'] },
      { name: 'Kondoa', cities: ['Kondoa'] },
      { name: 'Kongwa', cities: ['Kongwa', 'Kibaigwa'] },
      { name: 'Mpwapwa', cities: ['Mpwapwa', 'Godegode'] },
    ],
  },
  {
    name: 'Geita',
    subGroup: 'Mainland',
    capital: 'Geita',
    lat: -2.8725,
    lng: 32.2295,
    districts: [
      { name: 'Geita Town', cities: ['Geita'], areas: ['Kalangalala', 'Nyankumbu', 'Mtakuja'] },
      { name: 'Geita District', cities: ['Katoro', 'Nkome'] },
      { name: 'Bukombe', cities: ['Ushirombo'] },
      { name: 'Chato', cities: ['Chato', 'Bwanga'] },
      { name: 'Mbogwe', cities: ['Masumbwe'] },
      { name: 'Nyang\'hwale', cities: ['Kharumwa'] },
    ],
  },
  {
    name: 'Iringa',
    subGroup: 'Mainland',
    capital: 'Iringa',
    lat: -7.7667,
    lng: 35.7,
    districts: [
      { name: 'Iringa Municipal', cities: ['Iringa'], areas: ['Kihesa', 'Gangilonga', 'Ipogolo', 'Mkwawa', 'Mlandege'] },
      { name: 'Iringa District', cities: ['Ilula', 'Kalenga'] },
      { name: 'Kilolo', cities: ['Kilolo', 'Ilula'] },
      { name: 'Mafinga Town', cities: ['Mafinga'] },
      { name: 'Mufindi', cities: ['Mafinga', 'Kasanga'] },
    ],
  },
  {
    name: 'Kagera',
    subGroup: 'Mainland',
    capital: 'Bukoba',
    lat: -1.3315,
    lng: 31.8122,
    districts: [
      { name: 'Bukoba Municipal', cities: ['Bukoba'], areas: ['Rwamishenye', 'Hamugembe', 'Bilele'] },
      { name: 'Bukoba District', cities: ['Maruku', 'Kemondo'] },
      { name: 'Biharamulo', cities: ['Biharamulo'] },
      { name: 'Karagwe', cities: ['Kayanga', 'Omurushaka'] },
      { name: 'Kyerwa', cities: ['Kyerwa', 'Murongo'] },
      { name: 'Missenyi', cities: ['Bunazi', 'Mutukula'], areas: ['Mutukula Border'] },
      { name: 'Muleba', cities: ['Muleba', 'Kamachumu'] },
      { name: 'Ngara', cities: ['Ngara', 'Rusumo'], areas: ['Rusumo Border'] },
    ],
  },
  {
    name: 'Katavi',
    subGroup: 'Mainland',
    capital: 'Mpanda',
    lat: -6.3438,
    lng: 31.0695,
    districts: [
      { name: 'Mpanda Municipal', cities: ['Mpanda'] },
      { name: 'Mlele', cities: ['Inyonga'] },
      { name: 'Mpimbwe', cities: ['Usevya'] },
      { name: 'Nsimbo', cities: ['Nsimbo'] },
      { name: 'Tanganyika', cities: ['Karema', 'Mishamo'] },
    ],
  },
  {
    name: 'Kigoma',
    subGroup: 'Mainland',
    capital: 'Kigoma',
    lat: -4.8769,
    lng: 29.6267,
    districts: [
      { name: 'Kigoma-Ujiji Municipal', cities: ['Kigoma', 'Ujiji'], areas: ['Mwanga', 'Ujiji', 'Bangwe'] },
      { name: 'Kigoma District', cities: ['Mwandiga', 'Mahembe'] },
      { name: 'Buhigwe', cities: ['Buhigwe'] },
      { name: 'Kakonko', cities: ['Kakonko'] },
      { name: 'Kasulu Town', cities: ['Kasulu'] },
      { name: 'Kasulu District', cities: ['Makere'] },
      { name: 'Kibondo', cities: ['Kibondo'] },
      { name: 'Uvinza', cities: ['Uvinza', 'Ilagala'] },
    ],
  },
  {
    name: 'Kilimanjaro',
    subGroup: 'Mainland',
    capital: 'Moshi',
    lat: -3.3349,
    lng: 37.3404,
    districts: [
      { name: 'Moshi Municipal', cities: ['Moshi'], areas: ['Mawenzi', 'Majengo', 'Kiboriloni', 'Shanty Town', 'Pasua'] },
      { name: 'Moshi District', cities: ['Himo', 'Marangu'] },
      { name: 'Hai', cities: ['Bomang\'ombe', 'Kia'] },
      { name: 'Mwanga', cities: ['Mwanga'] },
      { name: 'Rombo', cities: ['Mkuu', 'Tarakea'], areas: ['Tarakea Border'] },
      { name: 'Same', cities: ['Same', 'Hedaru'] },
      { name: 'Siha', cities: ['Sanya Juu'] },
    ],
  },
  {
    name: 'Lindi',
    subGroup: 'Mainland',
    capital: 'Lindi',
    lat: -9.9971,
    lng: 39.7165,
    districts: [
      { name: 'Lindi Municipal', cities: ['Lindi'] },
      { name: 'Kilwa', cities: ['Kilwa Masoko', 'Kilwa Kivinje'] },
      { name: 'Liwale', cities: ['Liwale'] },
      { name: 'Mtama', cities: ['Mtama'] },
      { name: 'Nachingwea', cities: ['Nachingwea'] },
      { name: 'Ruangwa', cities: ['Ruangwa'] },
    ],
  },
  {
    name: 'Manyara',
    subGroup: 'Mainland',
    capital: 'Babati',
    lat: -4.2167,
    lng: 35.75,
    districts: [
      { name: 'Babati Town', cities: ['Babati'] },
      { name: 'Babati District', cities: ['Dareda', 'Magugu'] },
      { name: 'Hanang', cities: ['Katesh'] },
      { name: 'Kiteto', cities: ['Kibaya'] },
      { name: 'Mbulu Town', cities: ['Mbulu'] },
      { name: 'Mbulu District', cities: ['Haydom'] },
      { name: 'Simanjiro', cities: ['Orkesumet', 'Mererani'] },
    ],
  },
  {
    name: 'Mara',
    subGroup: 'Mainland',
    capital: 'Musoma',
    lat: -1.5,
    lng: 33.8,
    districts: [
      { name: 'Musoma Municipal', cities: ['Musoma'] },
      { name: 'Musoma District', cities: ['Mugango'] },
      { name: 'Bunda Town', cities: ['Bunda'] },
      { name: 'Bunda District', cities: ['Nansimo'] },
      { name: 'Butiama', cities: ['Butiama'] },
      { name: 'Rorya', cities: ['Ingri Juu', 'Shirati'] },
      { name: 'Serengeti', cities: ['Mugumu'] },
      { name: 'Tarime Town', cities: ['Tarime', 'Sirari'], areas: ['Sirari Border'] },
      { name: 'Tarime District', cities: ['Nyamongo'] },
    ],
  },
  {
    name: 'Mbeya',
    subGroup: 'Mainland',
    capital: 'Mbeya',
    lat: -8.9094,
    lng: 33.4608,
    districts: [
      { name: 'Mbeya City', cities: ['Mbeya'], areas: ['Mwanjelwa', 'Soko Matola', 'Uyole', 'Iyunga', 'Forest', 'Soweto'] },
      { name: 'Mbeya District', cities: ['Mbalizi'] },
      { name: 'Busokelo', cities: ['Lwangwa'] },
      { name: 'Chunya', cities: ['Chunya', 'Makongolosi'] },
      { name: 'Kyela', cities: ['Kyela', 'Kasumulu'], areas: ['Kasumulu Border'] },
      { name: 'Mbarali', cities: ['Rujewa', 'Chimala'] },
      { name: 'Rungwe', cities: ['Tukuyu'] },
    ],
  },
  {
    name: 'Morogoro',
    subGroup: 'Mainland',
    capital: 'Morogoro',
    lat: -6.8278,
    lng: 37.6591,
    districts: [
      { name: 'Morogoro Municipal', cities: ['Morogoro'], areas: ['Msamvu', 'Mazimbu', 'Kihonda', 'Kola Hill', 'Mafiga'] },
      { name: 'Morogoro District', cities: ['Mikese', 'Ngerengere'] },
      { name: 'Gairo', cities: ['Gairo'] },
      { name: 'Ifakara Town', cities: ['Ifakara'] },
      { name: 'Kilosa', cities: ['Kilosa', 'Mikumi'] },
      { name: 'Malinyi', cities: ['Malinyi'] },
      { name: 'Mlimba', cities: ['Mlimba'] },
      { name: 'Mvomero', cities: ['Turiani', 'Doma'] },
      { name: 'Ulanga', cities: ['Mahenge'] },
    ],
  },
  {
    name: 'Mtwara',
    subGroup: 'Mainland',
    capital: 'Mtwara',
    lat: -10.2736,
    lng: 40.1828,
    districts: [
      { name: 'Mtwara-Mikindani Municipal', cities: ['Mtwara', 'Mikindani'] },
      { name: 'Mtwara District', cities: ['Nanguruwe'] },
      { name: 'Masasi Town', cities: ['Masasi'] },
      { name: 'Masasi District', cities: ['Ndanda'] },
      { name: 'Nanyamba Town', cities: ['Nanyamba'] },
      { name: 'Nanyumbu', cities: ['Mangaka'] },
      { name: 'Newala Town', cities: ['Newala'] },
      { name: 'Newala District', cities: ['Kitangari'] },
      { name: 'Tandahimba', cities: ['Tandahimba'] },
    ],
  },
  {
    name: 'Mwanza',
    subGroup: 'Mainland',
    capital: 'Mwanza',
    lat: -2.5164,
    lng: 32.9175,
    districts: [
      { name: 'Nyamagana', cities: ['Mwanza'], areas: ['CBD', 'Nyakato', 'Buhongwa', 'Igoma', 'Mabatini', 'Pamba', 'Nyamagana'] },
      { name: 'Ilemela', cities: ['Mwanza'], areas: ['Kirumba', 'Pasiansi', 'Nyakato', 'Kiseke', 'Buswelu', 'Ilemela'] },
      { name: 'Buchosa', cities: ['Nyehunge'] },
      { name: 'Kwimba', cities: ['Ngudu'] },
      { name: 'Magu', cities: ['Magu', 'Kisesa'] },
      { name: 'Misungwi', cities: ['Misungwi', 'Usagara'] },
      { name: 'Sengerema', cities: ['Sengerema'] },
      { name: 'Ukerewe', cities: ['Nansio'] },
    ],
  },
  {
    name: 'Njombe',
    subGroup: 'Mainland',
    capital: 'Njombe',
    lat: -9.3333,
    lng: 34.7667,
    districts: [
      { name: 'Njombe Town', cities: ['Njombe'] },
      { name: 'Njombe District', cities: ['Lupembe'] },
      { name: 'Ludewa', cities: ['Ludewa'] },
      { name: 'Makambako Town', cities: ['Makambako'] },
      { name: 'Makete', cities: ['Iwawa'] },
      { name: 'Wanging\'ombe', cities: ['Igwachanya'] },
    ],
  },
  {
    name: 'Pwani',
    subGroup: 'Mainland',
    capital: 'Kibaha',
    lat: -6.7667,
    lng: 38.9167,
    districts: [
      { name: 'Kibaha Town', cities: ['Kibaha', 'Maili Moja'] },
      { name: 'Kibaha District', cities: ['Mlandizi'] },
      { name: 'Bagamoyo', cities: ['Bagamoyo'] },
      { name: 'Chalinze', cities: ['Chalinze'] },
      { name: 'Kibiti', cities: ['Kibiti'] },
      { name: 'Kisarawe', cities: ['Kisarawe'] },
      { name: 'Mafia', cities: ['Kilindoni'] },
      { name: 'Mkuranga', cities: ['Mkuranga', 'Vikindu'] },
      { name: 'Rufiji', cities: ['Ikwiriri', 'Utete'] },
    ],
  },
  {
    name: 'Rukwa',
    subGroup: 'Mainland',
    capital: 'Sumbawanga',
    lat: -7.9667,
    lng: 31.6167,
    districts: [
      { name: 'Sumbawanga Municipal', cities: ['Sumbawanga'] },
      { name: 'Sumbawanga District', cities: ['Laela'] },
      { name: 'Kalambo', cities: ['Matai'] },
      { name: 'Nkasi', cities: ['Namanyere', 'Kirando'] },
    ],
  },
  {
    name: 'Ruvuma',
    subGroup: 'Mainland',
    capital: 'Songea',
    lat: -10.6833,
    lng: 35.65,
    districts: [
      { name: 'Songea Municipal', cities: ['Songea'] },
      { name: 'Songea District', cities: ['Peramiho'] },
      { name: 'Madaba', cities: ['Madaba'] },
      { name: 'Mbinga Town', cities: ['Mbinga'] },
      { name: 'Mbinga District', cities: ['Kigonsera'] },
      { name: 'Namtumbo', cities: ['Namtumbo'] },
      { name: 'Nyasa', cities: ['Mbamba Bay'] },
      { name: 'Tunduru', cities: ['Tunduru'] },
    ],
  },
  {
    name: 'Shinyanga',
    subGroup: 'Mainland',
    capital: 'Shinyanga',
    lat: -3.6639,
    lng: 33.4212,
    districts: [
      { name: 'Shinyanga Municipal', cities: ['Shinyanga'] },
      { name: 'Shinyanga District', cities: ['Tinde'] },
      { name: 'Kahama Municipal', cities: ['Kahama'] },
      { name: 'Kishapu', cities: ['Mhunze', 'Mwadui'] },
      { name: 'Msalala', cities: ['Isaka'] },
      { name: 'Ushetu', cities: ['Nyamilangano'] },
    ],
  },
  {
    name: 'Simiyu',
    subGroup: 'Mainland',
    capital: 'Bariadi',
    lat: -2.8,
    lng: 33.9833,
    districts: [
      { name: 'Bariadi Town', cities: ['Bariadi'] },
      { name: 'Bariadi District', cities: ['Dutwa'] },
      { name: 'Busega', cities: ['Nyashimo', 'Lamadi'] },
      { name: 'Itilima', cities: ['Lagangabilili'] },
      { name: 'Maswa', cities: ['Maswa'] },
      { name: 'Meatu', cities: ['Mwanhuzi'] },
    ],
  },
  {
    name: 'Singida',
    subGroup: 'Mainland',
    capital: 'Singida',
    lat: -4.8167,
    lng: 34.75,
    districts: [
      { name: 'Singida Municipal', cities: ['Singida'] },
      { name: 'Singida District', cities: ['Ilongero'] },
      { name: 'Ikungi', cities: ['Ikungi'] },
      { name: 'Iramba', cities: ['Kiomboi'] },
      { name: 'Itigi', cities: ['Itigi'] },
      { name: 'Manyoni', cities: ['Manyoni'] },
      { name: 'Mkalama', cities: ['Nduguti'] },
    ],
  },
  {
    name: 'Songwe',
    subGroup: 'Mainland',
    capital: 'Vwawa',
    lat: -9.1167,
    lng: 32.9333,
    districts: [
      { name: 'Ileje', cities: ['Itumba'] },
      { name: 'Mbozi', cities: ['Vwawa'] },
      { name: 'Momba', cities: ['Chitete'] },
      { name: 'Songwe District', cities: ['Mkwajuni'] },
      { name: 'Tunduma Town', cities: ['Tunduma'], areas: ['Tunduma Border'] },
    ],
  },
  {
    name: 'Tabora',
    subGroup: 'Mainland',
    capital: 'Tabora',
    lat: -5.0162,
    lng: 32.8266,
    districts: [
      { name: 'Tabora Municipal', cities: ['Tabora'] },
      { name: 'Igunga', cities: ['Igunga'] },
      { name: 'Kaliua', cities: ['Kaliua'] },
      { name: 'Nzega Town', cities: ['Nzega'] },
      { name: 'Nzega District', cities: ['Bukene'] },
      { name: 'Sikonge', cities: ['Sikonge'] },
      { name: 'Urambo', cities: ['Urambo'] },
      { name: 'Uyui', cities: ['Isikizya'] },
    ],
  },
  {
    name: 'Tanga',
    subGroup: 'Mainland',
    capital: 'Tanga',
    lat: -5.0689,
    lng: 39.0988,
    districts: [
      { name: 'Tanga City', cities: ['Tanga'], areas: ['Chumbageni', 'Ngamiani', 'Mabawa', 'Sahare'] },
      { name: 'Bumbuli', cities: ['Bumbuli'] },
      { name: 'Handeni Town', cities: ['Handeni'] },
      { name: 'Handeni District', cities: ['Mkata'] },
      { name: 'Kilindi', cities: ['Songe'] },
      { name: 'Korogwe Town', cities: ['Korogwe'] },
      { name: 'Korogwe District', cities: ['Mombe'] },
      { name: 'Lushoto', cities: ['Lushoto'] },
      { name: 'Mkinga', cities: ['Maramba', 'Horohoro'], areas: ['Horohoro Border'] },
      { name: 'Muheza', cities: ['Muheza'] },
      { name: 'Pangani', cities: ['Pangani'] },
    ],
  },
  // Zanzibar (5)
  {
    name: 'Mjini Magharibi (Zanzibar Urban West)',
    subGroup: 'Zanzibar',
    capital: 'Zanzibar City',
    lat: -6.1659,
    lng: 39.2026,
    districts: [
      { name: 'Mjini', cities: ['Zanzibar City', 'Stone Town'], areas: ['Stone Town', 'Michenzani', 'Darajani', 'Malindi'] },
      { name: 'Magharibi A', cities: ['Bububu', 'Mtoni'] },
      { name: 'Magharibi B', cities: ['Fuoni', 'Kisauni', 'Chukwani'] },
    ],
  },
  {
    name: 'Kaskazini Unguja (Unguja North)',
    subGroup: 'Zanzibar',
    capital: 'Mkokotoni',
    lat: -5.88,
    lng: 39.26,
    districts: [
      { name: 'Kaskazini A', cities: ['Mkokotoni', 'Nungwi', 'Kendwa'] },
      { name: 'Kaskazini B', cities: ['Mahonda', 'Kiwengwa'] },
    ],
  },
  {
    name: 'Kusini Unguja (Unguja South)',
    subGroup: 'Zanzibar',
    capital: 'Koani',
    lat: -6.27,
    lng: 39.42,
    districts: [
      { name: 'Kati', cities: ['Dunga', 'Koani', 'Chwaka'] },
      { name: 'Kusini', cities: ['Makunduchi', 'Paje', 'Jambiani'] },
    ],
  },
  {
    name: 'Kaskazini Pemba (Pemba North)',
    subGroup: 'Zanzibar',
    capital: 'Wete',
    lat: -5.06,
    lng: 39.73,
    districts: [
      { name: 'Wete', cities: ['Wete', 'Kojani'] },
      { name: 'Micheweni', cities: ['Micheweni', 'Konde'] },
    ],
  },
  {
    name: 'Kusini Pemba (Pemba South)',
    subGroup: 'Zanzibar',
    capital: 'Chake Chake',
    lat: -5.25,
    lng: 39.77,
    districts: [
      { name: 'Chake Chake', cities: ['Chake Chake'] },
      { name: 'Mkoani', cities: ['Mkoani'] },
    ],
  },
];

// ---------------------------------------------------------------------------
// 2. KENYA (All 47 Official Counties)
// ---------------------------------------------------------------------------
const KENYA_REGIONS: LocationRegionData[] = [
  { name: 'Baringo', capital: 'Kabarnet', districts: [{ name: 'Baringo Central', cities: ['Kabarnet'] }, { name: 'Eldama Ravine', cities: ['Eldama Ravine'] }, { name: 'Mogotio', cities: ['Mogotio'] }] },
  { name: 'Bomet', capital: 'Bomet', districts: [{ name: 'Bomet Central', cities: ['Bomet'] }, { name: 'Sotik', cities: ['Sotik'] }] },
  { name: 'Bungoma', capital: 'Bungoma', districts: [{ name: 'Kanduyi', cities: ['Bungoma'] }, { name: 'Webuye East', cities: ['Webuye'] }, { name: 'Kimilili', cities: ['Kimilili'] }] },
  { name: 'Busia', capital: 'Busia', districts: [{ name: 'Matayos', cities: ['Busia'] }, { name: 'Teso North', cities: ['Malaba'], areas: ['Malaba Border'] }] },
  { name: 'Elgeyo-Marakwet', capital: 'Iten', districts: [{ name: 'Keiyo North', cities: ['Iten'] }, { name: 'Marakwet West', cities: ['Kapsowar'] }] },
  { name: 'Embu', capital: 'Embu', districts: [{ name: 'Manyatta', cities: ['Embu'] }, { name: 'Runyenjes', cities: ['Runyenjes'] }] },
  { name: 'Garissa', capital: 'Garissa', districts: [{ name: 'Garissa Township', cities: ['Garissa'] }, { name: 'Dadaab', cities: ['Dadaab'] }] },
  { name: 'Homa Bay', capital: 'Homa Bay', districts: [{ name: 'Homa Bay Town', cities: ['Homa Bay'] }, { name: 'Mbita', cities: ['Mbita'] }, { name: 'Oyugis', cities: ['Oyugis'] }] },
  { name: 'Isiolo', capital: 'Isiolo', districts: [{ name: 'Isiolo North', cities: ['Isiolo'] }, { name: 'Merti', cities: ['Merti'] }] },
  { name: 'Kajiado', capital: 'Kajiado', districts: [{ name: 'Kajiado Central', cities: ['Kajiado'] }, { name: 'Kajiado North', cities: ['Ngong', 'Ongata Rongai', 'Kiserian'] }, { name: 'Kajiado East', cities: ['Kitengela'] }, { name: 'Kajiado South', cities: ['Namanga', 'Loitokitok'], areas: ['Namanga Border'] }] },
  { name: 'Kakamega', capital: 'Kakamega', districts: [{ name: 'Lurambi', cities: ['Kakamega'] }, { name: 'Mumias West', cities: ['Mumias'] }] },
  { name: 'Kericho', capital: 'Kericho', districts: [{ name: 'Ainamoi', cities: ['Kericho'] }, { name: 'Litein', cities: ['Litein'] }] },
  { name: 'Kiambu', capital: 'Kiambu', districts: [{ name: 'Kiambu Town', cities: ['Kiambu'] }, { name: 'Thika Town', cities: ['Thika'] }, { name: 'Ruiru', cities: ['Ruiru'] }, { name: 'Kikuyu', cities: ['Kikuyu'] }, { name: 'Limuru', cities: ['Limuru'] }, { name: 'Juja', cities: ['Juja'] }] },
  { name: 'Kilifi', capital: 'Kilifi', districts: [{ name: 'Kilifi North', cities: ['Kilifi'] }, { name: 'Malindi', cities: ['Malindi'] }, { name: 'Mtwapa', cities: ['Mtwapa'] }, { name: 'Mariakani', cities: ['Mariakani'] }] },
  { name: 'Kirinyaga', capital: 'Kerugoya', districts: [{ name: 'Kirinyaga Central', cities: ['Kerugoya'] }, { name: 'Mwea', cities: ['Wang\'uru'] }] },
  { name: 'Kisii', capital: 'Kisii', districts: [{ name: 'Kitutu Chache South', cities: ['Kisii'] }, { name: 'Ogembo', cities: ['Ogembo'] }] },
  { name: 'Kisumu', capital: 'Kisumu', lat: -0.0917, lng: 34.768, districts: [{ name: 'Kisumu Central', cities: ['Kisumu'], areas: ['CBD', 'Kondele', 'Milimani', 'Nyalenda'] }, { name: 'Kisumu East', cities: ['Kibos'] }, { name: 'Nyando', cities: ['Ahero'] }] },
  { name: 'Kitui', capital: 'Kitui', districts: [{ name: 'Kitui Central', cities: ['Kitui'] }, { name: 'Mwingi Central', cities: ['Mwingi'] }] },
  { name: 'Kwale', capital: 'Kwale', districts: [{ name: 'Msambweni', cities: ['Ukunda', 'Diani'] }, { name: 'Matuga', cities: ['Kwale'] }, { name: 'Lunga Lunga', cities: ['Lunga Lunga'], areas: ['Lunga Lunga Border'] }] },
  { name: 'Laikipia', capital: 'Rumuruti', districts: [{ name: 'Laikipia East', cities: ['Nanyuki'] }, { name: 'Laikipia West', cities: ['Nyahururu', 'Rumuruti'] }] },
  { name: 'Lamu', capital: 'Lamu', districts: [{ name: 'Lamu West', cities: ['Lamu', 'Mpeketoni'] }] },
  { name: 'Machakos', capital: 'Machakos', districts: [{ name: 'Machakos Town', cities: ['Machakos'] }, { name: 'Mavoko', cities: ['Athi River', 'Syokimau', 'Mlolongo'] }] },
  { name: 'Makueni', capital: 'Wote', districts: [{ name: 'Makueni', cities: ['Wote'] }, { name: 'Kibwezi East', cities: ['Mtito Andei', 'Kibwezi'] }] },
  { name: 'Mandera', capital: 'Mandera', districts: [{ name: 'Mandera East', cities: ['Mandera'] }] },
  { name: 'Marsabit', capital: 'Marsabit', districts: [{ name: 'Saku', cities: ['Marsabit'] }, { name: 'Moyale', cities: ['Moyale'] }] },
  { name: 'Meru', capital: 'Meru', districts: [{ name: 'Imenti North', cities: ['Meru'] }, { name: 'Igembes', cities: ['Maua'] }] },
  { name: 'Migori', capital: 'Migori', districts: [{ name: 'Suna East', cities: ['Migori'] }, { name: 'Kuria West', cities: ['Isebania'], areas: ['Isebania Border'] }] },
  {
    name: 'Mombasa',
    capital: 'Mombasa',
    lat: -4.0435,
    lng: 39.6682,
    districts: [
      { name: 'Mvita', cities: ['Mombasa'], areas: ['CBD', 'Ganjoni', 'Old Town', 'Port Reitz'] },
      { name: 'Nyali', cities: ['Mombasa'], areas: ['Nyali', 'Kongowea'] },
      { name: 'Changamwe', cities: ['Mombasa'], areas: ['Changamwe', 'Mikindani'] },
      { name: 'Kisauni', cities: ['Mombasa'], areas: ['Bamburi', 'Kisauni'] },
      { name: 'Likoni', cities: ['Mombasa'], areas: ['Likoni'] },
      { name: 'Jomvu', cities: ['Mombasa'], areas: ['Miritini'] },
    ],
  },
  { name: 'Murang\'a', capital: 'Murang\'a', districts: [{ name: 'Kiharu', cities: ['Murang\'a'] }, { name: 'Maragua', cities: ['Kenol'] }] },
  {
    name: 'Nairobi',
    capital: 'Nairobi',
    lat: -1.2921,
    lng: 36.8219,
    districts: [
      { name: 'Starehe', cities: ['Nairobi'], areas: ['Nairobi CBD', 'Ngara', 'Pangani'] },
      { name: 'Westlands', cities: ['Nairobi'], areas: ['Westlands', 'Parklands', 'Kangemi', 'Lavington'] },
      { name: 'Dagoretti North', cities: ['Nairobi'], areas: ['Kilimani', 'Kileleshwa', 'Kawangware'] },
      { name: 'Lang\'ata', cities: ['Nairobi'], areas: ['Lang\'ata', 'Karen', 'South C'] },
      { name: 'Makadara', cities: ['Nairobi'], areas: ['Industrial Area', 'Donholm', 'South B'] },
      { name: 'Embakasi East', cities: ['Nairobi'], areas: ['JKIA', 'Embakasi', 'Fedha', 'Tassia'] },
      { name: 'Kasarani', cities: ['Nairobi'], areas: ['Kasarani', 'Roysambu', 'Githurai'] },
      { name: 'Kibra', cities: ['Nairobi'], areas: ['Kibra', 'Laini Saba'] },
      { name: 'Kamukunji', cities: ['Nairobi'], areas: ['Eastleigh', 'Gikomba'] },
    ],
  },
  { name: 'Nakuru', capital: 'Nakuru', lat: -0.3031, lng: 36.08, districts: [{ name: 'Nakuru Town East', cities: ['Nakuru'] }, { name: 'Naivasha', cities: ['Naivasha'] }, { name: 'Gilgil', cities: ['Gilgil'] }] },
  { name: 'Nandi', capital: 'Kapsabet', districts: [{ name: 'Emgwen', cities: ['Kapsabet'] }, { name: 'Nandi Hills', cities: ['Nandi Hills'] }] },
  { name: 'Narok', capital: 'Narok', districts: [{ name: 'Narok North', cities: ['Narok'] }, { name: 'Trans Mara West', cities: ['Kilgoris'] }] },
  { name: 'Nyamira', capital: 'Nyamira', districts: [{ name: 'West Mugirango', cities: ['Nyamira'] }] },
  { name: 'Nyandarua', capital: 'Ol Kalou', districts: [{ name: 'Ol Kalou', cities: ['Ol Kalou'] }] },
  { name: 'Nyeri', capital: 'Nyeri', districts: [{ name: 'Nyeri Town', cities: ['Nyeri'] }, { name: 'Mathira', cities: ['Karatina'] }] },
  { name: 'Samburu', capital: 'Maralal', districts: [{ name: 'Samburu Central', cities: ['Maralal'] }] },
  { name: 'Siaya', capital: 'Siaya', districts: [{ name: 'Alego Usonga', cities: ['Siaya'] }, { name: 'Bondo', cities: ['Bondo'] }] },
  { name: 'Taita-Taveta', capital: 'Mwatate', districts: [{ name: 'Voi', cities: ['Voi'] }, { name: 'Taveta', cities: ['Taveta'], areas: ['Holili/Taveta Border'] }, { name: 'Mwatate', cities: ['Mwatate'] }] },
  { name: 'Tana River', capital: 'Hola', districts: [{ name: 'Galole', cities: ['Hola'] }] },
  { name: 'Tharaka-Nithi', capital: 'Kathwana', districts: [{ name: 'Chuka', cities: ['Chuka'] }] },
  { name: 'Trans Nzoia', capital: 'Kitale', districts: [{ name: 'Kiminini', cities: ['Kitale'] }] },
  { name: 'Turkana', capital: 'Lodwar', districts: [{ name: 'Turkana Central', cities: ['Lodwar'] }, { name: 'Turkana West', cities: ['Kakuma', 'Lokichogio'] }] },
  { name: 'Uasin Gishu', capital: 'Eldoret', lat: 0.5143, lng: 35.2698, districts: [{ name: 'Kapseret', cities: ['Eldoret'] }, { name: 'Soy', cities: ['Eldoret'] }] },
  { name: 'Vihiga', capital: 'Mbale', districts: [{ name: 'Vihiga', cities: ['Mbale'] }, { name: 'Luanda', cities: ['Luanda'] }] },
  { name: 'Wajir', capital: 'Wajir', districts: [{ name: 'Wajir East', cities: ['Wajir'] }] },
  { name: 'West Pokot', capital: 'Kapenguria', districts: [{ name: 'Kapenguria', cities: ['Kapenguria'] }] },
];

// ---------------------------------------------------------------------------
// 3. UGANDA (4 Regions with Major Cities & Districts)
// ---------------------------------------------------------------------------
const UGANDA_REGIONS: LocationRegionData[] = [
  {
    name: 'Central Region',
    capital: 'Kampala',
    lat: 0.3476,
    lng: 32.5825,
    districts: [
      { name: 'Kampala', cities: ['Kampala'], areas: ['Central Division', 'Kawempe', 'Makindye', 'Nakawa', 'Rubaga', 'Ntinda', 'Kololo', 'Nakasero'] },
      { name: 'Wakiso', cities: ['Entebbe', 'Kira', 'Nansana', 'Makindye Ssabagabo'], areas: ['Entebbe Airport', 'Bweyogerere', 'Najjera'] },
      { name: 'Mukono', cities: ['Mukono', 'Seeta'] },
      { name: 'Masaka', cities: ['Masaka'] },
      { name: 'Luweero', cities: ['Luweero', 'Wobulenzi'] },
      { name: 'Mpigi', cities: ['Mpigi'] },
      { name: 'Mityana', cities: ['Mityana'] },
      { name: 'Mubende', cities: ['Mubende'] },
      { name: 'Kyotera', cities: ['Kyotera', 'Mutukula'], areas: ['Mutukula Border'] },
    ],
  },
  {
    name: 'Eastern Region',
    capital: 'Jinja',
    lat: 0.4244,
    lng: 33.2041,
    districts: [
      { name: 'Jinja', cities: ['Jinja'] },
      { name: 'Mbale', cities: ['Mbale'] },
      { name: 'Tororo', cities: ['Tororo', 'Malaba'], areas: ['Malaba Border'] },
      { name: 'Busia', cities: ['Busia'], areas: ['Busia Border'] },
      { name: 'Iganga', cities: ['Iganga'] },
      { name: 'Soroti', cities: ['Soroti'] },
      { name: 'Kamuli', cities: ['Kamuli'] },
    ],
  },
  {
    name: 'Northern Region',
    capital: 'Gulu',
    lat: 2.7724,
    lng: 32.2881,
    districts: [
      { name: 'Gulu', cities: ['Gulu'] },
      { name: 'Lira', cities: ['Lira'] },
      { name: 'Arua', cities: ['Arua'] },
      { name: 'Amuru', cities: ['Elegu'], areas: ['Elegu / Nimule Border'] },
      { name: 'Kitgum', cities: ['Kitgum'] },
      { name: 'Moroto', cities: ['Moroto'] },
    ],
  },
  {
    name: 'Western Region',
    capital: 'Mbarara',
    lat: -0.6072,
    lng: 30.6545,
    districts: [
      { name: 'Mbarara', cities: ['Mbarara'] },
      { name: 'Kabarole', cities: ['Fort Portal'] },
      { name: 'Kasese', cities: ['Kasese', 'Mpondwe'], areas: ['Mpondwe Border'] },
      { name: 'Kabale', cities: ['Kabale', 'Katuna'], areas: ['Katuna / Gatuna Border'] },
      { name: 'Kisoro', cities: ['Kisoro', 'Cyanika'] },
      { name: 'Hoima', cities: ['Hoima'] },
      { name: 'Bushenyi', cities: ['Bushenyi', 'Ishaka'] },
      { name: 'Ntungamo', cities: ['Ntungamo', 'Mirama Hills'] },
    ],
  },
];

// ---------------------------------------------------------------------------
// 4. RWANDA (5 Official Provinces — All 30 Official Districts)
// ---------------------------------------------------------------------------
const RWANDA_REGIONS: LocationRegionData[] = [
  {
    name: 'Kigali City',
    capital: 'Kigali',
    lat: -1.9441,
    lng: 30.0619,
    districts: [
      { name: 'Gasabo', cities: ['Kigali'], areas: ['Remera', 'Kimihurura', 'Kacyiru', 'Gisozi', 'Kimironko', 'Bumbogo'] },
      { name: 'Kicukiro', cities: ['Kigali'], areas: ['Kicukiro Centre', 'Kanombe', 'Nyarugunga', 'Gikondo'] },
      { name: 'Nyarugenge', cities: ['Kigali'], areas: ['CBD', 'Nyamirambo', 'Nyabugogo', 'Kimisagara'] },
    ],
  },
  {
    name: 'Eastern Province',
    capital: 'Rwamagana',
    districts: [
      { name: 'Bugesera', cities: ['Nyamata'] },
      { name: 'Gatsibo', cities: ['Kabarore'] },
      { name: 'Kayonza', cities: ['Kayonza'] },
      { name: 'Kirehe', cities: ['Kirehe', 'Rusumo'], areas: ['Rusumo Border'] },
      { name: 'Ngoma', cities: ['Kibungo'] },
      { name: 'Nyagatare', cities: ['Nyagatare', 'Kagitumba'] },
      { name: 'Rwamagana', cities: ['Rwamagana'] },
    ],
  },
  {
    name: 'Northern Province',
    capital: 'Musanze',
    districts: [
      { name: 'Burera', cities: ['Cyanika'] },
      { name: 'Gakenke', cities: ['Gakenke'] },
      { name: 'Gicumbi', cities: ['Byumba', 'Gatuna'], areas: ['Gatuna Border'] },
      { name: 'Musanze', cities: ['Musanze (Ruhengeri)'] },
      { name: 'Rulindo', cities: ['Base'] },
    ],
  },
  {
    name: 'Southern Province',
    capital: 'Nyanza',
    districts: [
      { name: 'Gisagara', cities: ['Ndora'] },
      { name: 'Huye', cities: ['Huye (Butare)'] },
      { name: 'Kamonyi', cities: ['Kamonyi'] },
      { name: 'Muhanga', cities: ['Muhanga (Gitarama)'] },
      { name: 'Nyamagabe', cities: ['Nyamagabe'] },
      { name: 'Nyanza', cities: ['Nyanza'] },
      { name: 'Nyaruguru', cities: ['Kibeho'] },
      { name: 'Ruhango', cities: ['Ruhango'] },
    ],
  },
  {
    name: 'Western Province',
    capital: 'Karongi',
    districts: [
      { name: 'Karongi', cities: ['Kibuye'] },
      { name: 'Ngororero', cities: ['Ngororero'] },
      { name: 'Nyabihu', cities: ['Mukamira'] },
      { name: 'Nyamasheke', cities: ['Nyamasheke'] },
      { name: 'Rubavu', cities: ['Gisenyi'], areas: ['Goma/Rubavu Border'] },
      { name: 'Rusizi', cities: ['Cyangugu'] },
      { name: 'Rutsiro', cities: ['Rutsiro'] },
    ],
  },
];

// ---------------------------------------------------------------------------
// 5. BURUNDI (5 Official Reformed Provinces — mapping major districts/former provinces)
// ---------------------------------------------------------------------------
const BURUNDI_REGIONS: LocationRegionData[] = [
  {
    name: 'Bujumbura',
    capital: 'Bujumbura',
    lat: -3.3614,
    lng: 29.3599,
    districts: [
      { name: 'Bujumbura Mairie', cities: ['Bujumbura'], areas: ['Rohero', 'Buyenzi', 'Kamenge', 'Ngagara', 'Bujumbura Port'] },
      { name: 'Bujumbura Rural', cities: ['Isale', 'Kabezi', 'Kanyosha'] },
      { name: 'Bubanza', cities: ['Bubanza', 'Mpanda'] },
      { name: 'Cibitoke', cities: ['Cibitoke', 'Rugombo'] },
    ],
  },
  {
    name: 'Gitega',
    capital: 'Gitega',
    lat: -3.4271,
    lng: 29.9246,
    districts: [
      { name: 'Gitega', cities: ['Gitega'] },
      { name: 'Karuzi', cities: ['Karuzi'] },
      { name: 'Muramvya', cities: ['Muramvya'] },
      { name: 'Mwaro', cities: ['Mwaro'] },
    ],
  },
  {
    name: 'Butanyerera',
    capital: 'Ngozi',
    districts: [
      { name: 'Ngozi', cities: ['Ngozi'] },
      { name: 'Kayanza', cities: ['Kayanza'] },
      { name: 'Kirundo', cities: ['Kirundo'] },
    ],
  },
  {
    name: 'Buhumuza',
    capital: 'Cankuzo',
    districts: [
      { name: 'Cankuzo', cities: ['Cankuzo'] },
      { name: 'Muyinga', cities: ['Muyinga'] },
      { name: 'Ruyigi', cities: ['Ruyigi'] },
    ],
  },
  {
    name: 'Burunga',
    capital: 'Makamba',
    districts: [
      { name: 'Makamba', cities: ['Makamba'] },
      { name: 'Bururi', cities: ['Bururi'] },
      { name: 'Rumonge', cities: ['Rumonge'] },
      { name: 'Rutana', cities: ['Rutana'] },
    ],
  },
];

// ---------------------------------------------------------------------------
// 6. DEMOCRATIC REPUBLIC OF CONGO (All 26 Official Provinces)
// ---------------------------------------------------------------------------
const DRC_REGIONS: LocationRegionData[] = [
  { name: 'Bas-Uele', capital: 'Buta', districts: [{ name: 'Buta', cities: ['Buta'] }] },
  { name: 'Équateur', capital: 'Mbandaka', districts: [{ name: 'Mbandaka', cities: ['Mbandaka'] }] },
  { name: 'Haut-Katanga', capital: 'Lubumbashi', lat: -11.6609, lng: 27.4794, districts: [{ name: 'Lubumbashi', cities: ['Lubumbashi'], areas: ['CBD', 'Kampemba', 'Katuba'] }, { name: 'Likasi', cities: ['Likasi'] }, { name: 'Kasumbalesa', cities: ['Kasumbalesa'], areas: ['Kasumbalesa Border'] }] },
  { name: 'Haut-Lomami', capital: 'Kamina', districts: [{ name: 'Kamina', cities: ['Kamina'] }] },
  { name: 'Haut-Uele', capital: 'Isiro', districts: [{ name: 'Isiro', cities: ['Isiro'] }] },
  { name: 'Ituri', capital: 'Bunia', districts: [{ name: 'Bunia', cities: ['Bunia'] }, { name: 'Aru', cities: ['Aru'] }] },
  { name: 'Kasaï', capital: 'Tshikapa', districts: [{ name: 'Tshikapa', cities: ['Tshikapa'] }] },
  { name: 'Kasaï-Central', capital: 'Kananga', districts: [{ name: 'Kananga', cities: ['Kananga'] }] },
  { name: 'Kasaï-Oriental', capital: 'Mbuji-Mayi', districts: [{ name: 'Mbuji-Mayi', cities: ['Mbuji-Mayi'] }] },
  { name: 'Kinshasa', capital: 'Kinshasa', lat: -4.4419, lng: 15.2663, districts: [{ name: 'Lukunga', cities: ['Kinshasa'], areas: ['Gombe', 'Ngaliema', 'Barumbu'] }, { name: 'Funa', cities: ['Kinshasa'], areas: ['Kalamu', 'Kasa-Vubu', 'Bandalungwa'] }, { name: 'Mont Amba', cities: ['Kinshasa'], areas: ['Limete', 'Matete', 'Lemba'] }, { name: 'Tshangu', cities: ['Kinshasa'], areas: ['Masina', 'N\'djili', 'Kimbanseke'] }] },
  { name: 'Kongo Central', capital: 'Matadi', districts: [{ name: 'Matadi', cities: ['Matadi'] }, { name: 'Boma', cities: ['Boma'] }] },
  { name: 'Kwango', capital: 'Kenge', districts: [{ name: 'Kenge', cities: ['Kenge'] }] },
  { name: 'Kwilu', capital: 'Bandundu', districts: [{ name: 'Bandundu', cities: ['Bandundu'] }, { name: 'Kikwit', cities: ['Kikwit'] }] },
  { name: 'Lomami', capital: 'Kabinda', districts: [{ name: 'Kabinda', cities: ['Kabinda'] }] },
  { name: 'Lualaba', capital: 'Kolwezi', districts: [{ name: 'Kolwezi', cities: ['Kolwezi'] }] },
  { name: 'Mai-Ndombe', capital: 'Inongo', districts: [{ name: 'Inongo', cities: ['Inongo'] }] },
  { name: 'Maniema', capital: 'Kindu', districts: [{ name: 'Kindu', cities: ['Kindu'] }] },
  { name: 'Mongala', capital: 'Lisala', districts: [{ name: 'Lisala', cities: ['Lisala'] }] },
  { name: 'Nord-Kivu', capital: 'Goma', lat: -1.6585, lng: 29.2205, districts: [{ name: 'Goma', cities: ['Goma'], areas: ['Goma Centre', 'Karisimbi'] }, { name: 'Beni', cities: ['Beni', 'Kasindi'] }, { name: 'Butembo', cities: ['Butembo'] }] },
  { name: 'Nord-Ubangi', capital: 'Gbadolite', districts: [{ name: 'Gbadolite', cities: ['Gbadolite'] }] },
  { name: 'Sankuru', capital: 'Lusambo', districts: [{ name: 'Lusambo', cities: ['Lusambo'] }] },
  { name: 'Sud-Kivu', capital: 'Bukavu', lat: -2.5083, lng: 28.8608, districts: [{ name: 'Bukavu', cities: ['Bukavu'], areas: ['Ibanda', 'Kadutu', 'Bagira'] }, { name: 'Uvira', cities: ['Uvira'] }] },
  { name: 'Sud-Ubangi', capital: 'Gemena', districts: [{ name: 'Gemena', cities: ['Gemena'] }] },
  { name: 'Tanganyika', capital: 'Kalemie', districts: [{ name: 'Kalemie', cities: ['Kalemie'] }] },
  { name: 'Tshopo', capital: 'Kisangani', districts: [{ name: 'Kisangani', cities: ['Kisangani'] }] },
  { name: 'Tshuapa', capital: 'Boende', districts: [{ name: 'Boende', cities: ['Boende'] }] },
];

// ---------------------------------------------------------------------------
// 7. SOUTH SUDAN (10 Official States + 3 Administrative Areas)
// ---------------------------------------------------------------------------
const SOUTH_SUDAN_REGIONS: LocationRegionData[] = [
  { name: 'Central Equatoria', capital: 'Juba', lat: 4.8594, lng: 31.5713, districts: [{ name: 'Juba', cities: ['Juba'], areas: ['Hai Cinema', 'Konyo Konyo', 'Custom Market', 'Jebel'] }, { name: 'Yei', cities: ['Yei'] }] },
  { name: 'Eastern Equatoria', capital: 'Torit', districts: [{ name: 'Torit', cities: ['Torit'] }, { name: 'Magwi', cities: ['Nimule'], areas: ['Nimule Border'] }, { name: 'Kapoeta South', cities: ['Kapoeta'] }] },
  { name: 'Western Equatoria', capital: 'Yambio', districts: [{ name: 'Yambio', cities: ['Yambio'] }, { name: 'Maridi', cities: ['Maridi'] }] },
  { name: 'Jonglei', capital: 'Bor', districts: [{ name: 'Bor South', cities: ['Bor'] }] },
  { name: 'Lakes', capital: 'Rumbek', districts: [{ name: 'Rumbek Centre', cities: ['Rumbek'] }] },
  { name: 'Northern Bahr el Ghazal', capital: 'Aweil', districts: [{ name: 'Aweil Centre', cities: ['Aweil'] }] },
  { name: 'Western Bahr el Ghazal', capital: 'Wau', districts: [{ name: 'Wau', cities: ['Wau'] }] },
  { name: 'Unity', capital: 'Bentiu', districts: [{ name: 'Rubkona', cities: ['Bentiu', 'Rubkona'] }] },
  { name: 'Upper Nile', capital: 'Malakal', districts: [{ name: 'Malakal', cities: ['Malakal'] }, { name: 'Renk', cities: ['Renk'] }] },
  { name: 'Warrap', capital: 'Kuajok', districts: [{ name: 'Gogrial West', cities: ['Kuajok'] }] },
  { name: 'Abyei Administrative Area', capital: 'Abyei', districts: [{ name: 'Abyei', cities: ['Abyei'] }] },
  { name: 'Greater Pibor Administrative Area', capital: 'Pibor', districts: [{ name: 'Pibor', cities: ['Pibor'] }] },
  { name: 'Ruweng Administrative Area', capital: 'Pariang', districts: [{ name: 'Pariang', cities: ['Pariang'] }] },
];

// ---------------------------------------------------------------------------
// 8. SOMALIA (18 Official Administrative Regions)
// ---------------------------------------------------------------------------
const SOMALIA_REGIONS: LocationRegionData[] = [
  { name: 'Banadir', capital: 'Mogadishu', lat: 2.0469, lng: 45.3182, districts: [{ name: 'Mogadishu', cities: ['Mogadishu'], areas: ['Bakara', 'Hodan', 'Hamar Weyne', 'Waberi', 'Karaan', 'Airport / Aden Adde'] }] },
  { name: 'Awdal', capital: 'Borama', districts: [{ name: 'Borama', cities: ['Borama'] }] },
  { name: 'Bakool', capital: 'Xuddur', districts: [{ name: 'Xuddur', cities: ['Xuddur'] }] },
  { name: 'Bari', capital: 'Bosaso', lat: 11.2842, lng: 49.1816, districts: [{ name: 'Bosaso', cities: ['Bosaso'] }] },
  { name: 'Bay', capital: 'Baidoa', districts: [{ name: 'Baidoa', cities: ['Baidoa'] }] },
  { name: 'Galguduud', capital: 'Dhusamareb', districts: [{ name: 'Dhusamareb', cities: ['Dhusamareb'] }] },
  { name: 'Gedo', capital: 'Garbahaarreey', districts: [{ name: 'Garbahaarreey', cities: ['Garbahaarreey'] }, { name: 'Beled Hawo', cities: ['Beled Hawo'] }] },
  { name: 'Hiiraan', capital: 'Beledweyne', districts: [{ name: 'Beledweyne', cities: ['Beledweyne'] }] },
  { name: 'Lower Juba (Jubbada Hoose)', capital: 'Kismayo', lat: -0.3582, lng: 42.5454, districts: [{ name: 'Kismayo', cities: ['Kismayo'] }, { name: 'Afmadow', cities: ['Afmadow', 'Dhobley'] }] },
  { name: 'Middle Juba (Jubbada Dhexe)', capital: 'Bu\'aale', districts: [{ name: 'Bu\'aale', cities: ['Bu\'aale'] }] },
  { name: 'Mudug', capital: 'Galkayo', districts: [{ name: 'Galkayo', cities: ['Galkayo'] }] },
  { name: 'Nugal', capital: 'Garowe', districts: [{ name: 'Garowe', cities: ['Garowe'] }] },
  { name: 'Sanaag', capital: 'Erigavo', districts: [{ name: 'Erigavo', cities: ['Erigavo'] }] },
  { name: 'Lower Shabelle (Shabeellaha Hoose)', capital: 'Marka', districts: [{ name: 'Marka', cities: ['Marka'] }, { name: 'Afgooye', cities: ['Afgooye'] }] },
  { name: 'Middle Shabelle (Shabeellaha Dhexe)', capital: 'Jowhar', districts: [{ name: 'Jowhar', cities: ['Jowhar'] }] },
  { name: 'Sool', capital: 'Las Anod', districts: [{ name: 'Las Anod', cities: ['Las Anod'] }] },
  { name: 'Togdheer', capital: 'Burao', districts: [{ name: 'Burao', cities: ['Burao'] }] },
  { name: 'Woqooyi Galbeed', capital: 'Hargeisa', lat: 9.56, lng: 44.065, districts: [{ name: 'Hargeisa', cities: ['Hargeisa'] }, { name: 'Berbera', cities: ['Berbera'] }] },
];

export const EAST_AFRICA_COUNTRIES: LocationCountryConfig[] = [
  {
    code: 'TZ',
    name: 'Tanzania',
    nativeNames: { en: 'Tanzania', sw: 'Tanzania', fr: 'Tanzanie' },
    isEacPartner: true,
    dialCode: '+255',
    currency: 'TZS',
    active: true,
    centerLat: -6.369,
    centerLng: 34.8888,
    adminLabels: DEFAULT_ADMIN_LABELS_TZ,
    regions: TANZANIA_REGIONS,
  },
  {
    code: 'KE',
    name: 'Kenya',
    nativeNames: { en: 'Kenya', sw: 'Kenya', fr: 'Kenya' },
    isEacPartner: true,
    dialCode: '+254',
    currency: 'KES',
    active: true,
    centerLat: -0.0236,
    centerLng: 37.9062,
    adminLabels: DEFAULT_ADMIN_LABELS_KE,
    regions: KENYA_REGIONS,
  },
  {
    code: 'UG',
    name: 'Uganda',
    nativeNames: { en: 'Uganda', sw: 'Uganda', fr: 'Ouganda' },
    isEacPartner: true,
    dialCode: '+256',
    currency: 'UGX',
    active: true,
    centerLat: 1.3733,
    centerLng: 32.2903,
    adminLabels: DEFAULT_ADMIN_LABELS_UG,
    regions: UGANDA_REGIONS,
  },
  {
    code: 'RW',
    name: 'Rwanda',
    nativeNames: { en: 'Rwanda', sw: 'Rwanda', fr: 'Rwanda' },
    isEacPartner: true,
    dialCode: '+250',
    currency: 'RWF',
    active: true,
    centerLat: -1.9403,
    centerLng: 29.8739,
    adminLabels: DEFAULT_ADMIN_LABELS_RW,
    regions: RWANDA_REGIONS,
  },
  {
    code: 'BI',
    name: 'Burundi',
    nativeNames: { en: 'Burundi', sw: 'Burundi', fr: 'Burundi' },
    isEacPartner: true,
    dialCode: '+257',
    currency: 'BIF',
    active: true,
    centerLat: -3.3731,
    centerLng: 29.9189,
    adminLabels: DEFAULT_ADMIN_LABELS_BI,
    regions: BURUNDI_REGIONS,
  },
  {
    code: 'CD',
    name: 'Democratic Republic of Congo',
    nativeNames: {
      en: 'Democratic Republic of Congo',
      sw: 'Jamhuri ya Kidemokrasia ya Kongo (DRC)',
      fr: 'République Démocratique du Congo',
    },
    isEacPartner: true,
    dialCode: '+243',
    currency: 'CDF',
    active: true,
    centerLat: -4.0383,
    centerLng: 21.7587,
    adminLabels: DEFAULT_ADMIN_LABELS_CD,
    regions: DRC_REGIONS,
  },
  {
    code: 'SS',
    name: 'South Sudan',
    nativeNames: { en: 'South Sudan', sw: 'Sudan Kusini', fr: 'Soudan du Sud' },
    isEacPartner: true,
    dialCode: '+211',
    currency: 'SSP',
    active: true,
    centerLat: 6.877,
    centerLng: 31.307,
    adminLabels: DEFAULT_ADMIN_LABELS_SS,
    regions: SOUTH_SUDAN_REGIONS,
  },
  {
    code: 'SO',
    name: 'Somalia',
    nativeNames: { en: 'Somalia', sw: 'Somalia', fr: 'Somalie' },
    isEacPartner: true,
    dialCode: '+252',
    currency: 'SOS',
    active: true,
    centerLat: 5.1521,
    centerLng: 46.1996,
    adminLabels: DEFAULT_ADMIN_LABELS_SO,
    regions: SOMALIA_REGIONS,
  },
];

// Optional coordination hubs across EAC (never mandatory for local deliveries)
export const DEFAULT_EAC_HUBS: LogisticsHubCandidate[] = [
  { id: 'hub_tz_dar', name: 'Dar es Salaam Port & Freight Hub', code: 'DAR-HUB', countryCode: 'TZ', countryName: 'Tanzania', region: 'Dar es Salaam', district: 'Ilala', city: 'Dar es Salaam', hubType: 'port_hub', active: true, lat: -6.8161, lng: 39.2804, supportedCorridors: ['TZ', 'KE', 'RW', 'BI', 'CD', 'UG'] },
  { id: 'hub_tz_mza', name: 'Mwanza Lake Zone Hub', code: 'MZA-HUB', countryCode: 'TZ', countryName: 'Tanzania', region: 'Mwanza', district: 'Nyamagana', city: 'Mwanza', hubType: 'regional_hub', active: true, lat: -2.5164, lng: 32.9175, supportedCorridors: ['TZ', 'UG', 'RW', 'KE'] },
  { id: 'hub_tz_aru', name: 'Arusha Northern Corridor Hub', code: 'JRO-HUB', countryCode: 'TZ', countryName: 'Tanzania', region: 'Arusha', district: 'Arusha City', city: 'Arusha', hubType: 'border_gateway', active: true, lat: -3.3869, lng: 36.683, supportedCorridors: ['TZ', 'KE'] },
  { id: 'hub_tz_dod', name: 'Dodoma Central Transit Hub', code: 'DOD-HUB', countryCode: 'TZ', countryName: 'Tanzania', region: 'Dodoma', district: 'Dodoma City', city: 'Dodoma', hubType: 'regional_hub', active: true, lat: -6.163, lng: 35.7516, supportedCorridors: ['TZ'] },
  { id: 'hub_tz_mby', name: 'Mbeya Southern Corridor Hub', code: 'MBY-HUB', countryCode: 'TZ', countryName: 'Tanzania', region: 'Mbeya', district: 'Mbeya City', city: 'Mbeya', hubType: 'regional_hub', active: true, lat: -8.9094, lng: 33.4608, supportedCorridors: ['TZ', 'CD'] },
  { id: 'hub_ke_nbo', name: 'Nairobi Industrial Area Hub', code: 'NBO-HUB', countryCode: 'KE', countryName: 'Kenya', region: 'Nairobi', district: 'Makadara', city: 'Nairobi', hubType: 'regional_hub', active: true, lat: -1.3032, lng: 36.8548, supportedCorridors: ['KE', 'TZ', 'UG', 'SS', 'SO', 'RW'] },
  { id: 'hub_ke_mba', name: 'Mombasa Port Gateway', code: 'MBA-HUB', countryCode: 'KE', countryName: 'Kenya', region: 'Mombasa', district: 'Mvita', city: 'Mombasa', hubType: 'port_hub', active: true, lat: -4.0435, lng: 39.6682, supportedCorridors: ['KE', 'UG', 'RW', 'BI', 'CD', 'SS', 'TZ'] },
  { id: 'hub_ug_kla', name: 'Kampala Freight Depot', code: 'KLA-HUB', countryCode: 'UG', countryName: 'Uganda', region: 'Central Region', district: 'Kampala', city: 'Kampala', hubType: 'regional_hub', active: true, lat: 0.3476, lng: 32.5825, supportedCorridors: ['UG', 'KE', 'RW', 'SS', 'CD', 'TZ'] },
  { id: 'hub_rw_kgl', name: 'Kigali Central Logistics Hub', code: 'KGL-HUB', countryCode: 'RW', countryName: 'Rwanda', region: 'Kigali City', district: 'Kicukiro', city: 'Kigali', hubType: 'regional_hub', active: true, lat: -1.9441, lng: 30.0619, supportedCorridors: ['RW', 'TZ', 'UG', 'BI', 'CD'] },
  { id: 'hub_bi_bjm', name: 'Bujumbura Lake Port Hub', code: 'BJM-HUB', countryCode: 'BI', countryName: 'Burundi', region: 'Bujumbura', district: 'Bujumbura Mairie', city: 'Bujumbura', hubType: 'port_hub', active: true, lat: -3.3614, lng: 29.3599, supportedCorridors: ['BI', 'TZ', 'RW', 'CD'] },
  { id: 'hub_cd_gom', name: 'Goma Eastern DRC Gateway', code: 'GOM-HUB', countryCode: 'CD', countryName: 'Democratic Republic of Congo', region: 'Nord-Kivu', district: 'Goma', city: 'Goma', hubType: 'border_gateway', active: true, lat: -1.6585, lng: 29.2205, supportedCorridors: ['CD', 'RW', 'UG', 'TZ'] },
  { id: 'hub_cd_fbm', name: 'Lubumbashi Freight Hub', code: 'FBM-HUB', countryCode: 'CD', countryName: 'Democratic Republic of Congo', region: 'Haut-Katanga', district: 'Lubumbashi', city: 'Lubumbashi', hubType: 'regional_hub', active: true, lat: -11.6609, lng: 27.4794, supportedCorridors: ['CD', 'TZ'] },
  { id: 'hub_ss_jub', name: 'Juba Distribution Hub', code: 'JUB-HUB', countryCode: 'SS', countryName: 'South Sudan', region: 'Central Equatoria', district: 'Juba', city: 'Juba', hubType: 'border_gateway', active: true, lat: 4.8594, lng: 31.5713, supportedCorridors: ['SS', 'UG', 'KE'] },
  { id: 'hub_so_mgq', name: 'Mogadishu Port & Air Hub', code: 'MGQ-HUB', countryCode: 'SO', countryName: 'Somalia', region: 'Banadir', district: 'Mogadishu', city: 'Mogadishu', hubType: 'port_hub', active: true, lat: 2.0469, lng: 45.3182, supportedCorridors: ['SO', 'KE'] },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function norm(value: string | undefined | null): string {
  return (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function getCountryConfig(code: string | undefined | null): LocationCountryConfig | undefined {
  const clean = (code || '').trim().toUpperCase();
  return EAST_AFRICA_COUNTRIES.find((c) => c.code === clean);
}

export function getLocalizedCountryName(country: LocationCountryConfig, language?: string): string {
  const base = (language || 'en').split('-')[0].toLowerCase();
  if (base === 'sw') return country.nativeNames.sw;
  if (base === 'fr') return country.nativeNames.fr;
  return country.nativeNames.en;
}

export function getAvailableCountries(overrides: CustomLocationOverride[] = []): LocationCountryConfig[] {
  const base = [...EAST_AFRICA_COUNTRIES];
  const existingCodes = new Set(base.map((c) => c.code));
  for (const ov of overrides) {
    if (!ov.active) continue;
    const cc = ov.countryCode.trim().toUpperCase();
    if (!cc || existingCodes.has(cc)) continue;
    existingCodes.add(cc);
    base.push({
      code: cc,
      name: ov.countryName || cc,
      nativeNames: { en: ov.countryName || cc, sw: ov.countryName || cc, fr: ov.countryName || cc },
      isEacPartner: false,
      dialCode: '+',
      currency: 'USD',
      active: true,
      centerLat: ov.lat ?? 0,
      centerLng: ov.lng ?? 20,
      adminLabels: DEFAULT_ADMIN_LABELS_TZ,
      regions: [],
    });
  }
  return base;
}

export function getMergedRegions(
  countryCode: string,
  overrides: CustomLocationOverride[] = [],
): LocationRegionData[] {
  const country = getCountryConfig(countryCode);
  const byName = new Map<string, LocationRegionData>();
  if (country) {
    for (const r of country.regions) {
      byName.set(norm(r.name), {
        ...r,
        districts: r.districts.map((d) => ({
          ...d,
          cities: d.cities ? [...d.cities] : [],
          areas: d.areas ? [...d.areas] : [],
        })),
      });
    }
  }
  const cc = countryCode.trim().toUpperCase();
  for (const ov of overrides) {
    if (!ov.active || ov.countryCode.trim().toUpperCase() !== cc) continue;
    const rName = ov.region.trim();
    if (!rName) continue;
    const key = norm(rName);
    let existingRegion = byName.get(key);
    if (!existingRegion) {
      existingRegion = { name: rName, lat: ov.lat, lng: ov.lng, districts: [] };
      byName.set(key, existingRegion);
    }
    if (ov.district?.trim()) {
      const dName = ov.district.trim();
      let dEntry = existingRegion.districts.find((d) => norm(d.name) === norm(dName));
      if (!dEntry) {
        dEntry = { name: dName, cities: [], areas: [] };
        existingRegion.districts.push(dEntry);
      }
      if (ov.city?.trim() && !dEntry.cities?.some((c) => norm(c) === norm(ov.city))) {
        dEntry.cities = [...(dEntry.cities || []), ov.city.trim()];
      }
      if (ov.ward?.trim() && !dEntry.areas?.some((a) => norm(a) === norm(ov.ward))) {
        dEntry.areas = [...(dEntry.areas || []), ov.ward.trim()];
      }
    }
  }
  return Array.from(byName.values());
}

export function getMergedDistricts(
  countryCode: string,
  regionName: string,
  overrides: CustomLocationOverride[] = [],
): LocationDistrictData[] {
  const regions = getMergedRegions(countryCode, overrides);
  const found = regions.find((r) => norm(r.name) === norm(regionName));
  return found ? found.districts : [];
}

export function getMergedCities(
  countryCode: string,
  regionName: string,
  districtName?: string,
  overrides: CustomLocationOverride[] = [],
): string[] {
  const districts = getMergedDistricts(countryCode, regionName, overrides);
  const out = new Set<string>();
  const target = districtName?.trim()
    ? districts.filter((d) => norm(d.name) === norm(districtName))
    : districts;
  for (const d of target) {
    for (const c of d.cities || []) out.add(c);
  }
  return Array.from(out);
}

export function getMergedAreas(
  countryCode: string,
  regionName: string,
  districtName?: string,
  overrides: CustomLocationOverride[] = [],
): string[] {
  const districts = getMergedDistricts(countryCode, regionName, overrides);
  const out = new Set<string>();
  const target = districtName?.trim()
    ? districts.filter((d) => norm(d.name) === norm(districtName))
    : districts;
  for (const d of target) {
    for (const a of d.areas || []) out.add(a);
  }
  return Array.from(out);
}

export interface LocationSearchHit {
  countryCode: string;
  countryName: string;
  region: string;
  district?: string;
  city?: string;
  ward?: string;
  label: string;
  lat?: number;
  lng?: number;
}

export function searchEastAfricaLocations(
  query: string,
  countryCode?: string,
  overrides: CustomLocationOverride[] = [],
  limit = 16,
): LocationSearchHit[] {
  const q = norm(query);
  if (!q) return [];
  const countries = countryCode
    ? getAvailableCountries(overrides).filter((c) => c.code === countryCode.trim().toUpperCase())
    : getAvailableCountries(overrides);

  const hits: LocationSearchHit[] = [];
  for (const c of countries) {
    const regions = getMergedRegions(c.code, overrides);
    for (const r of regions) {
      if (norm(r.name).includes(q) || norm(r.capital).includes(q)) {
        hits.push({
          countryCode: c.code,
          countryName: c.name,
          region: r.name,
          city: r.capital,
          label: `${r.capital || r.name}, ${r.name}, ${c.name}`,
          lat: r.lat,
          lng: r.lng,
        });
      }
      for (const d of r.districts) {
        if (norm(d.name).includes(q)) {
          hits.push({
            countryCode: c.code,
            countryName: c.name,
            region: r.name,
            district: d.name,
            city: d.cities?.[0],
            label: `${d.name}, ${r.name}, ${c.name}`,
            lat: r.lat,
            lng: r.lng,
          });
        }
        for (const area of d.areas || []) {
          if (norm(area).includes(q)) {
            hits.push({
              countryCode: c.code,
              countryName: c.name,
              region: r.name,
              district: d.name,
              city: d.cities?.[0],
              ward: area,
              label: `${area}, ${d.cities?.[0] || d.name}, ${r.name}, ${c.name}`,
              lat: r.lat,
              lng: r.lng,
            });
          }
        }
        for (const city of d.cities || []) {
          if (norm(city).includes(q) && norm(city) !== norm(r.capital)) {
            hits.push({
              countryCode: c.code,
              countryName: c.name,
              region: r.name,
              district: d.name,
              city,
              label: `${city}, ${d.name}, ${r.name}, ${c.name}`,
              lat: r.lat,
              lng: r.lng,
            });
          }
        }
      }
      if (hits.length >= limit * 2) break;
    }
    if (hits.length >= limit * 2) break;
  }

  const seen = new Set<string>();
  const unique: LocationSearchHit[] = [];
  for (const h of hits) {
    const key = norm(h.label);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(h);
    if (unique.length >= limit) break;
  }
  return unique;
}

/**
 * Classifies shipment delivery scope purely from structured pickup & destination.
 * Examples:
 * - Kariakoo (Ilala, DSM, TZ) → Mbagala (Temeke, DSM, TZ) => 'same_city'
 * - Arusha City → Longido (same region, different district) => 'inter_district'
 * - Dar es Salaam → Mwanza => 'inter_regional'
 * - Tanzania → Kenya => 'cross_border' (both EAC partners)
 * - Tanzania → non-EAC country => 'international'
 */
export function classifyDeliveryType(
  pickup: Partial<StructuredLocation>,
  destination: Partial<StructuredLocation>,
): DeliveryScopeType {
  const pCountry = (pickup.countryCode || '').trim().toUpperCase();
  const dCountry = (destination.countryCode || '').trim().toUpperCase();

  if (pCountry && dCountry && pCountry !== dCountry) {
    const bothEac =
      EAC_COUNTRY_CODES.includes(pCountry as EacCountryCode) &&
      EAC_COUNTRY_CODES.includes(dCountry as EacCountryCode);
    return bothEac ? 'cross_border' : 'international';
  }

  const pRegion = norm(pickup.region);
  const dRegion = norm(destination.region);
  if (pRegion && dRegion && pRegion !== dRegion) {
    return 'inter_regional';
  }

  const pCity = norm(pickup.city);
  const dCity = norm(destination.city);
  if (pCity && dCity && pCity === dCity) {
    return 'same_city';
  }

  const pDist = norm(pickup.district);
  const dDist = norm(destination.district);
  if (pDist && dDist && pDist !== dDist) {
    return 'inter_district';
  }

  if (pRegion && dRegion && pRegion === dRegion) {
    return 'same_region';
  }

  return 'same_city';
}

export function isLocalDeliveryType(deliveryType: DeliveryScopeType): boolean {
  return deliveryType === 'same_city' || deliveryType === 'same_region' || deliveryType === 'inter_district';
}

/**
 * Suggests OPTIONAL logistics coordination hubs ONLY for long-distance
 * (`inter_regional`, `cross_border`, `international`) shipments.
 * Local deliveries (`same_city`, `same_region`, `inter_district`) ALWAYS return [].
 */
export function suggestLogisticsHubs(params: {
  pickup: Partial<StructuredLocation>;
  destination: Partial<StructuredLocation>;
  hubs?: LogisticsHubCandidate[];
  deliveryType?: DeliveryScopeType;
  maxResults?: number;
}): HubSuggestionResult[] {
  const scope = params.deliveryType || classifyDeliveryType(params.pickup, params.destination);
  if (isLocalDeliveryType(scope)) {
    return [];
  }

  const pool = (params.hubs && params.hubs.length > 0 ? params.hubs : DEFAULT_EAC_HUBS).filter(
    (h) => h.active,
  );
  const pCountry = (params.pickup.countryCode || '').trim().toUpperCase();
  const dCountry = (params.destination.countryCode || '').trim().toUpperCase();
  const pRegion = norm(params.pickup.region);
  const dRegion = norm(params.destination.region);
  const pCity = norm(params.pickup.city);
  const dCity = norm(params.destination.city);

  const scored: HubSuggestionResult[] = [];
  for (const hub of pool) {
    let score = 0;
    const reasons: string[] = [];
    const hCountry = hub.countryCode.trim().toUpperCase();

    if (pCountry && hCountry === pCountry) {
      score += 30;
      if (pRegion && norm(hub.region) === pRegion) {
        score += 35;
        reasons.push(`Origin region (${hub.region})`);
      } else if (pCity && norm(hub.city) === pCity) {
        score += 30;
        reasons.push(`Origin city (${hub.city})`);
      } else {
        reasons.push(`Origin country (${hub.countryName})`);
      }
    }
    if (dCountry && hCountry === dCountry) {
      score += 25;
      if (dRegion && norm(hub.region) === dRegion) {
        score += 30;
        reasons.push(`Destination region (${hub.region})`);
      } else if (dCity && norm(hub.city) === dCity) {
        score += 25;
        reasons.push(`Destination city (${hub.city})`);
      }
    }
    if (scope === 'cross_border' || scope === 'international') {
      if (hub.hubType === 'border_gateway' || hub.hubType === 'port_hub') {
        score += 20;
        reasons.push(hub.hubType === 'border_gateway' ? 'Border gateway' : 'Port/freight gateway');
      }
      const corridors = (hub.supportedCorridors || []).map((c) => c.toUpperCase());
      if (pCountry && dCountry && corridors.includes(pCountry) && corridors.includes(dCountry)) {
        score += 25;
        reasons.push(`Supports ${pCountry}→${dCountry} corridor`);
      }
    }

    if (score >= 45) {
      scored.push({
        hub,
        score,
        reason: reasons.length > 0 ? reasons.join(' · ') : `Optional hub in ${hub.city}`,
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, params.maxResults ?? 3);
}

export function formatStructuredLocationLabel(
  loc: Partial<StructuredLocation> | undefined | null,
  maxLen = 120,
): string {
  if (!loc) return '';
  const parts: string[] = [];
  const pushUnique = (val?: string) => {
    const clean = (val || '').trim();
    if (!clean) return;
    if (!parts.some((p) => norm(p) === norm(clean))) {
      parts.push(clean);
    }
  };
  pushUnique(loc.street);
  pushUnique(loc.ward);
  pushUnique(loc.city);
  if (!loc.city || norm(loc.district) !== norm(loc.city)) {
    pushUnique(loc.district);
  }
  pushUnique(loc.region);
  pushUnique(loc.countryName || (loc.countryCode ? getCountryConfig(loc.countryCode)?.name : undefined));
  return parts.join(', ').slice(0, maxLen);
}

export function validateStructuredLocation(
  loc: Partial<StructuredLocation> | undefined | null,
): { valid: boolean; missingFields: string[] } {
  const missingFields: string[] = [];
  if (!loc?.countryCode?.trim()) missingFields.push('countryCode');
  if (!loc?.region?.trim()) missingFields.push('region');
  if (!loc?.city?.trim() && !loc?.district?.trim() && !loc?.ward?.trim() && !loc?.street?.trim()) {
    missingFields.push('city');
  }
  return { valid: missingFields.length === 0, missingFields };
}
