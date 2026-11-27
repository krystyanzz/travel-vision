// Nome da cidade como o viajante brasileiro fala, por código IATA.
// A base do OurAirports traz o município em inglês ("Lisbon") ou o município do próprio aeroporto
// ("Ferno (VA)" para Milão-Malpensa, "Zaventem" para Bruxelas); aqui fica a correção para exibição e busca.

export const CITY_PT_BY_IATA: Readonly<Record<string, string>> = {
  // Brasil (grafia)
  GIG: "Rio de Janeiro", SDU: "Rio de Janeiro",
  // Portugal e Espanha
  LIS: "Lisboa", FNC: "Funchal (Madeira)", SVQ: "Sevilha", VLC: "Valência", PMI: "Palma de Maiorca", AGP: "Málaga",
  // Itália
  FCO: "Roma", CIA: "Roma", MXP: "Milão", LIN: "Milão", BGY: "Bérgamo", FLR: "Florença", VCE: "Veneza", NAP: "Nápoles",
  BLQ: "Bolonha", TRN: "Turim",
  // França, Benelux, Suíça, Alemanha, Áustria
  CDG: "Paris", ORY: "Paris", MRS: "Marselha", BRU: "Bruxelas", AMS: "Amsterdã", ZRH: "Zurique", GVA: "Genebra",
  BSL: "Basileia", MUC: "Munique", FRA: "Frankfurt", BER: "Berlim", HAM: "Hamburgo", CGN: "Colônia", VIE: "Viena",
  // Reino Unido e Irlanda
  LHR: "Londres", LGW: "Londres", STN: "Londres", LTN: "Londres", LCY: "Londres", EDI: "Edimburgo",
  // Leste e Norte da Europa
  PRG: "Praga", WAW: "Varsóvia", KRK: "Cracóvia", BUD: "Budapeste", ATH: "Atenas", IST: "Istambul", SAW: "Istambul",
  CPH: "Copenhague", ARN: "Estocolmo", OSL: "Oslo", HEL: "Helsinque", SVO: "Moscou", DME: "Moscou",
  // Américas
  JFK: "Nova York", LGA: "Nova York", EWR: "Nova York (Newark)", IAD: "Washington", DCA: "Washington",
  SFO: "São Francisco", MSY: "Nova Orleans", YUL: "Montreal", MEX: "Cidade do México", PTY: "Cidade do Panamá",
  BOG: "Bogotá", MVD: "Montevidéu", ASU: "Assunção", SXM: "São Martinho",
  // África, Oriente Médio e Ásia
  CPT: "Cidade do Cabo", JNB: "Joanesburgo", RAK: "Marrakech", NBO: "Nairóbi", ADD: "Adis Abeba", NRT: "Tóquio",
  HND: "Tóquio", PEK: "Pequim", PKX: "Pequim", PVG: "Xangai", SHA: "Xangai", ICN: "Seul", SIN: "Singapura",
  DEL: "Nova Délhi",
};
