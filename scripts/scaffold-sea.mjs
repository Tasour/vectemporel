#!/usr/bin/env node
/**
 * Écrit les quatre parcours d'Asie du Sud-Est à partir d'une trame compacte.
 *
 * Chaque bloc pointe une page Wikipédia francophone existante (titres vérifiés
 * par l'API) et fixe son ancrage : année et, quand le lieu compte, coordonnées.
 * Le script est idempotent : il réécrit `content/parcours/<slug>.json` et laisse
 * la curation des quizz intacte.
 *
 * Usage : node scripts/scaffold-sea.mjs
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

/** [id, titre de l'article, année, objectif, minutes?, coordonnées?] */
const b = (id, title, year, objective, minutes = 9, place) => ({
  id, title, year, objective, minutes, ...(place ? { place } : {}),
});

const COUNTRIES = [
  {
    slug: 'cambodge',
    title: 'Histoire du Cambodge',
    subtitle: 'Du Fou-nan à nos jours',
    modules: [
      {
        id: 'kh-premiers-royaumes',
        title: 'Les premiers royaumes',
        from: 50,
        to: 802,
        chapters: [
          {
            id: 'kh-founan',
            title: 'Le Fou-nan',
            axes: [{
              id: 'kh-founan-axe',
              title: 'Un carrefour maritime',
              blocks: [
                b('kh-founan', 'Fou-nan', 250, 'Situer le Fou-nan, premier État marchand de la région', 9, [105.15, 10.25]),
              ],
            }],
          },
          {
            id: 'kh-tchenla',
            title: 'Le Tchen-la',
            axes: [{
              id: 'kh-tchenla-axe',
              title: 'La relève intérieure',
              blocks: [
                b('kh-tchenla', 'Tchen-la', 650, 'Comprendre comment le Tchen-la succède au Fou-nan', 8, [105.8, 15.1]),
              ],
            }],
          },
        ],
      },
      {
        id: 'kh-angkor',
        title: "L'empire d'Angkor",
        from: 802,
        to: 1431,
        chapters: [
          {
            id: 'kh-angkor-empire',
            title: 'La fondation impériale',
            axes: [{
              id: 'kh-angkor-empire-axe',
              title: "L'empire khmer",
              blocks: [
                b('kh-empire-khmer', 'Empire khmer', 802, "Reconnaître l'empire khmer et son organisation", 11, [103.87, 13.41]),
                b('kh-yasovarman', 'Yasovarman Ier', 889, 'Relier un roi fondateur à sa capitale', 8, [103.87, 13.41]),
              ],
            }],
          },
          {
            id: 'kh-angkor-vat',
            title: 'Angkor Vat',
            axes: [{
              id: 'kh-angkor-vat-axe',
              title: 'Le temple-roi',
              blocks: [
                b('kh-angkor-vat', 'Angkor Vat', 1150, 'Identifier le commanditaire et la fonction du temple', 10, [103.87, 13.41]),
                b('kh-suryavarman', 'Suryavarman II', 1113, 'Situer le règne qui construit Angkor Vat', 8),
              ],
            }],
          },
          {
            id: 'kh-bayon',
            title: 'Le Bayon et la fin du cycle',
            axes: [{
              id: 'kh-bayon-axe',
              title: 'Jayavarman VII',
              blocks: [
                b('kh-jayavarman-vii', 'Jayavarman VII', 1181, 'Reconnaître le roi bouddhiste d’Angkor', 9),
                b('kh-angkor', 'Angkor', 1200, 'Décrire le site d’Angkor et son urbanisme', 12, [103.87, 13.41]),
              ],
            }],
          },
        ],
      },
      {
        id: 'kh-declin',
        title: 'Entre Siam et Viêt Nam',
        from: 1431,
        to: 1863,
        chapters: [
          {
            id: 'kh-declin-siam',
            title: 'La pression siamoise',
            axes: [{
              id: 'kh-declin-siam-axe',
              title: 'Ayutthaya',
              blocks: [
                b('kh-ayutthaya', "Royaume d'Ayutthaya", 1431, 'Comprendre la puissance qui pressure le Cambodge', 10, [100.58, 14.35]),
              ],
            }],
          },
          {
            id: 'kh-royaume-khmer',
            title: 'Le royaume khmer',
            axes: [{
              id: 'kh-royaume-khmer-axe',
              title: 'Un État sous tutelle',
              blocks: [
                b('kh-cambodge', 'Cambodge', 1600, 'Situer le Cambodge moderne dans ses frontières', 10, [104.92, 11.55]),
              ],
            }],
          },
        ],
      },
      {
        id: 'kh-protectorat',
        title: 'Le protectorat français',
        from: 1863,
        to: 1953,
        chapters: [
          {
            id: 'kh-protectorat-fondation',
            title: "L'instauration",
            axes: [{
              id: 'kh-protectorat-fondation-axe',
              title: 'Le traité de 1863',
              blocks: [
                b('kh-protectorat-francais', 'Protectorat français du Cambodge', 1863, 'Comprendre le passage sous tutelle française', 10, [104.92, 11.55]),
                b('kh-norodom', 'Norodom', 1860, 'Identifier le roi qui signe le protectorat', 9),
              ],
            }],
          },
          {
            id: 'kh-protectorat-indochine',
            title: "L'Indochine française",
            axes: [{
              id: 'kh-protectorat-indochine-axe',
              title: 'Une union coloniale',
              blocks: [
                b('kh-indochine', 'Indochine française', 1887, "Situer le Cambodge dans l'Union indochinoise", 11, [105.85, 21.03]),
              ],
            }],
          },
        ],
      },
      {
        id: 'kh-independance-sihanouk',
        title: "L'indépendance et Sihanouk",
        from: 1953,
        to: 1970,
        chapters: [
          {
            id: 'kh-sihanouk',
            title: 'Le Sangkum',
            axes: [{
              id: 'kh-sihanouk-axe',
              title: 'Le prince au pouvoir',
              blocks: [
                b('kh-sihanouk', 'Norodom Sihanouk', 1953, 'Reconnaître le prince qui mène le pays à l’indépendance', 11, [104.92, 11.55]),
              ],
            }],
          },
          {
            id: 'kh-neutralite',
            title: 'La neutralité débordée',
            axes: [{
              id: 'kh-neutralite-axe',
              title: 'La guerre voisine',
              blocks: [
                b('kh-guerre-civile', 'Guerre civile cambodgienne (1967-1975)', 1968, 'Comprendre les causes de la guerre civile', 11, [104.92, 11.55]),
              ],
            }],
          },
        ],
      },
      {
        id: 'kh-republique-khmere',
        title: 'La République khmère',
        from: 1970,
        to: 1975,
        chapters: [
          {
            id: 'kh-republique-khmere-coup',
            title: 'Le coup d’État',
            axes: [{
              id: 'kh-republique-khmere-coup-axe',
              title: 'Lon Nol',
              blocks: [
                b('kh-republique-khmere', 'République khmère', 1970, 'Identifier le régime qui renverse Sihanouk', 9, [104.92, 11.55]),
              ],
            }],
          },
          {
            id: 'kh-republique-khmere-chute',
            title: 'La chute',
            axes: [{
              id: 'kh-republique-khmere-chute-axe',
              title: 'Phnom Penh en 1975',
              blocks: [
                b('kh-guerre-civile-suite', 'Chute de Phnom Penh', 1975, 'Comprendre la victoire des Khmers rouges', 10),
              ],
            }],
          },
        ],
      },
      {
        id: 'kh-kampuchea',
        title: 'Le Kampuchéa démocratique',
        from: 1975,
        to: 1979,
        chapters: [
          {
            id: 'kh-kampuchea-pouvoir',
            title: 'La prise du pouvoir',
            axes: [{
              id: 'kh-kampuchea-pouvoir-axe',
              title: 'Les Khmers rouges',
              blocks: [
                b('kh-khmers-rouges', 'Khmers rouges', 1975, 'Reconnaître le mouvement et son projet', 11, [104.92, 11.55]),
                b('kh-pol-pot', 'Pol Pot', 1976, 'Identifier le dirigeant du régime', 9),
              ],
            }],
          },
          {
            id: 'kh-kampuchea-crimes',
            title: 'Les crimes',
            axes: [{
              id: 'kh-kampuchea-crimes-axe',
              title: 'Le génocide',
              blocks: [
                b('kh-kampuchea-democratique', 'Kampuchéa démocratique', 1976, 'Décrire le régime du Kampuchéa démocratique', 10),
                b('kh-tuol-sleng', 'Tuol Sleng', 1976, 'Reconnaître le centre de détention S-21', 9, [104.92, 11.55]),
                b('kh-genocide', 'Génocide cambodgien', 1977, 'Mesurer l’ampleur des violences', 10),
              ],
            }],
          },
        ],
      },
      {
        id: 'kh-reconstruction',
        title: 'La reconstruction',
        from: 1979,
        to: 1993,
        chapters: [
          {
            id: 'kh-reconstruction-rpk',
            title: 'La République populaire',
            axes: [{
              id: 'kh-reconstruction-rpk-axe',
              title: 'Sous tutelle vietnamienne',
              blocks: [
                b('kh-rpk', 'République populaire du Kampuchéa', 1979, 'Décrire le régime installé après 1979', 9, [104.92, 11.55]),
              ],
            }],
          },
          {
            id: 'kh-reconstruction-apronuc',
            title: 'La paix',
            axes: [{
              id: 'kh-reconstruction-apronuc-axe',
              title: 'Les Nations unies',
              blocks: [
                b('kh-apronuc', 'Autorité provisoire des Nations unies au Cambodge', 1992, 'Comprendre la transition sous l’ONU', 9, [104.92, 11.55]),
              ],
            }],
          },
        ],
      },
      {
        id: 'kh-royaume',
        title: 'Le royaume restauré',
        from: 1993,
        to: 2026,
        chapters: [
          {
            id: 'kh-royaume-monarchie',
            title: 'La monarchie rétablie',
            axes: [{
              id: 'kh-royaume-monarchie-axe',
              title: 'Le royaume constitutionnel',
              blocks: [
                b('kh-royaume-cambodge', 'Cambodge', 1993, 'Situer le Cambodge contemporain', 10, [104.92, 11.55]),
                b('kh-hun-sen', 'Hun Sen', 1985, 'Identifier le dirigeant durable du pays', 9),
              ],
            }],
          },
          {
            id: 'kh-royaume-justice',
            title: 'La justice et l’économie',
            axes: [{
              id: 'kh-royaume-justice-axe',
              title: 'Après le génocide',
              blocks: [
                b('kh-cetc', 'Chambres extraordinaires au sein des tribunaux cambodgiens', 2006, 'Comprendre le tribunal international', 8),
                b('kh-economie', 'Économie du Cambodge', 2010, 'Décrire l’économie d’aujourd’hui', 9),
              ],
            }],
          },
          {
            id: 'kh-royaume-culture',
            title: 'Culture vivante',
            axes: [{
              id: 'kh-royaume-culture-axe',
              title: 'Religion et patrimoine',
              blocks: [
                b('kh-bouddhisme', 'Bouddhisme au Cambodge', 1200, 'Situer la religion dominante', 9),
                b('kh-culture', 'Culture du Cambodge', 1200, 'Reconnaître les traits culturels du pays', 9),
              ],
            }],
          },
        ],
      },
    ],
  },
  {
    slug: 'vietnam',
    title: 'Histoire du Viêt Nam',
    subtitle: 'Des royaumes du fleuve Rouge au Đổi mới',
    modules: [
      {
        id: 'vn-origines',
        title: 'Les origines',
        from: -1000,
        to: -111,
        chapters: [
          {
            id: 'vn-origines-royaumes',
            title: 'Les premiers royaumes',
            axes: [{
              id: 'vn-origines-royaumes-axe',
              title: 'Au nord du fleuve Rouge',
              blocks: [
                b('vn-van-lang', 'Van Lang', -2879, 'Situer le royaume légendaire fondateur', 8, [105.4, 19.9]),
                b('vn-au-lac', 'Âu Lạc', -257, 'Identifier le royaume qui suit Van Lang', 9, [105.85, 21.03]),
              ],
            }],
          },
          {
            id: 'vn-origines-societe',
            title: 'La société ancienne',
            axes: [{
              id: 'vn-origines-societe-axe',
              title: 'Le Bronze',
              blocks: [
                b('vn-histoire', 'Histoire du Vietnam', -700, 'Comprendre les grandes périodes du pays', 12, [105.85, 21.03]),
              ],
            }],
          },
        ],
      },
      {
        id: 'vn-dynasties',
        title: 'Les dynasties nationales',
        from: 939,
        to: 1789,
        chapters: [
          {
            id: 'vn-dynasties-ly',
            title: 'Les Lý',
            axes: [{
              id: 'vn-dynasties-ly-axe',
              title: 'Hanoi pour capitale',
              blocks: [
                b('vn-dynastie-ly', 'Dynastie Lý', 1009, 'Situer la première grande dynastie indépendante', 9, [105.85, 21.03]),
              ],
            }],
          },
          {
            id: 'vn-dynasties-tran',
            title: 'Les Trần',
            axes: [{
              id: 'vn-dynasties-tran-axe',
              title: 'Résister aux Mongols',
              blocks: [
                b('vn-dynastie-tran', 'Dynastie Trần', 1225, 'Comprendre la résistance mongole', 10),
              ],
            }],
          },
          {
            id: 'vn-dynasties-le',
            title: 'Les Lê',
            axes: [{
              id: 'vn-dynasties-le-axe',
              title: 'Le roi-savant',
              blocks: [
                b('vn-dynastie-le', 'Dynastie Lê', 1428, 'Identifier la dynastie qui suit les Ming', 10, [105.85, 21.03]),
              ],
            }],
          },
        ],
      },
      {
        id: 'vn-sud',
        title: 'Les Nguyễn et le Sud',
        from: 1802,
        to: 1858,
        chapters: [
          {
            id: 'vn-sud-nguyen',
            title: 'La dernière dynastie',
            axes: [{
              id: 'vn-sud-nguyen-axe',
              title: 'Hué',
              blocks: [
                b('vn-dynastie-nguyen', 'Dynastie Nguyễn', 1802, 'Situer le dernier empereur du pays', 10, [107.58, 16.46]),
              ],
            }],
          },
          {
            id: 'vn-sud-tayson',
            title: 'Les Tây Sơn',
            axes: [{
              id: 'vn-sud-tayson-axe',
              title: 'Une révolte paysanne',
              blocks: [
                b('vn-tay-son', 'Tây Sơn', 1771, 'Comprendre la révolte qui unifie le pays', 9),
              ],
            }],
          },
        ],
      },
      {
        id: 'vn-colonisation',
        title: 'La conquête coloniale',
        from: 1858,
        to: 1945,
        chapters: [
          {
            id: 'vn-colonisation-conquete',
            title: 'Les premières conquêtes',
            axes: [{
              id: 'vn-colonisation-conquete-axe',
              title: 'La Cochinchine',
              blocks: [
                b('vn-cochinchine', 'Cochinchine', 1862, 'Situer la première colonie française', 9, [106.3, 10.3]),
                b('vn-indochine', 'Indochine française', 1887, 'Décrire l’ensemble indochinois', 11, [105.85, 21.03]),
              ],
            }],
          },
          {
            id: 'vn-colonisation-societe',
            title: 'La société coloniale',
            axes: [{
              id: 'vn-colonisation-societe-axe',
              title: 'Hué, capitale surveillée',
              blocks: [
                b('vn-hue', 'Ensemble de monuments de Hué', 1900, 'Reconnaître la capitale impériale', 8, [107.58, 16.46]),
              ],
            }],
          },
        ],
      },
      {
        id: 'vn-independance',
        title: "La guerre d'indépendance",
        from: 1945,
        to: 1954,
        chapters: [
          {
            id: 'vn-independance-ho-chi-minh',
            title: 'Hô Chi Minh',
            axes: [{
              id: 'vn-independance-ho-chi-minh-axe',
              title: 'La volonté d’indépendance',
              blocks: [
                b('vn-ho-chi-minh', 'Hô Chi Minh', 1945, 'Identifier le fondateur de la République', 10, [105.85, 21.03]),
              ],
            }],
          },
          {
            id: 'vn-independance-guerre',
            title: 'La guerre',
            axes: [{
              id: 'vn-independance-guerre-axe',
              title: 'Diên Biên Phu',
              blocks: [
                b('vn-guerre-indochine', "Guerre d'Indochine", 1946, 'Comprendre le déroulement du conflit', 11),
                b('vn-dien-bien-phu', 'Bataille de Diên Biên Phu', 1954, 'Situer la bataille décisive', 10, [103.02, 21.39]),
                b('vn-geneve', 'Accords de Genève', 1954, 'Comprendre la partition du pays', 9),
              ],
            }],
          },
        ],
      },
      {
        id: 'vn-partition',
        title: 'La partition',
        from: 1954,
        to: 1963,
        chapters: [
          {
            id: 'vn-partition-sud',
            title: 'Le Sud',
            axes: [{
              id: 'vn-partition-sud-axe',
              title: 'Deux États',
              blocks: [
                b('vn-bao-dai', 'Bảo Đại', 1949, 'Identifier le chef d’État contesté', 9),
                b('vn-ngo-dinh-diem', 'Ngô Đình Diệm', 1955, 'Reconnaître le président du Sud', 9, [106.7, 10.78]),
              ],
            }],
          },
          {
            id: 'vn-partition-front',
            title: 'La guérilla',
            axes: [{
              id: 'vn-partition-front-axe',
              title: 'Le Front national',
              blocks: [
                b('vn-fln', 'Front national de libération du Sud Viêt Nam', 1960, 'Comprendre la guérilla du Sud', 9),
              ],
            }],
          },
        ],
      },
      {
        id: 'vn-guerre',
        title: 'La guerre du Viêt Nam',
        from: 1964,
        to: 1975,
        chapters: [
          {
            id: 'vn-guerre-conflit',
            title: 'Le conflit',
            axes: [{
              id: 'vn-guerre-conflit-axe',
              title: 'Une guerre mondiale par procuration',
              blocks: [
                b('vn-guerre-vietnam', 'Guerre du Viêt Nam', 1964, 'Comprendre les camps et les phases', 12, [106.7, 10.78]),
                b('vn-tet', 'Offensive du Tết', 1968, 'Mesurer le tournant de 1968', 9, [106.7, 10.78]),
              ],
            }],
          },
          {
            id: 'vn-guerre-fin',
            title: 'La fin',
            axes: [{
              id: 'vn-guerre-fin-axe',
              title: 'Saigon',
              blocks: [
                b('vn-chute-saigon', 'Chute de Saigon', 1975, 'Situer la fin de la guerre', 9, [106.7, 10.78]),
              ],
            }],
          },
        ],
      },
      {
        id: 'vn-reunification',
        title: 'La réunification et le Đổi mới',
        from: 1976,
        to: 2026,
        chapters: [
          {
            id: 'vn-reunification-doi-moi',
            title: 'Le renouveau',
            axes: [{
              id: 'vn-reunification-doi-moi-axe',
              title: 'Ouvrir l’économie',
              blocks: [
                b('vn-doi-moi', 'Đổi mới', 1986, 'Comprendre la réforme économique', 10, [105.85, 21.03]),
                b('vn-economie-ville', 'Hô Chi Minh-Ville', 1990, 'Reconnaître la métropole du Sud', 8, [106.7, 10.78]),
              ],
            }],
          },
          {
            id: 'vn-reunification-culture',
            title: 'Culture et société',
            axes: [{
              id: 'vn-reunification-culture-axe',
              title: 'Le pays aujourd’hui',
              blocks: [
                b('vn-pays', 'Vietnam', 2000, 'Situer le Viêt Nam contemporain', 10, [105.85, 21.03]),
                b('vn-hanoi', 'Hanoï', 2000, 'Reconnaître la capitale', 8, [105.85, 21.03]),
              ],
            }],
          },
        ],
      },
    ],
  },
  {
    slug: 'laos',
    title: 'Histoire du Laos',
    subtitle: 'De Lan Xang à la République démocratique populaire',
    modules: [
      {
        id: 'la-origines',
        title: 'Les origines',
        from: -1000,
        to: 1353,
        chapters: [
          {
            id: 'la-origines-peuplement',
            title: 'Le pays du million d’éléphants',
            axes: [{
              id: 'la-origines-peuplement-axe',
              title: 'Avant Lan Xang',
              blocks: [
                b('la-histoire', 'Histoire du Laos', -500, 'Comprendre les grandes périodes du pays', 11, [102.6, 17.97]),
              ],
            }],
          },
          {
            id: 'la-origines-jarres',
            title: 'Les jarres de pierre',
            axes: [{
              id: 'la-origines-jarres-axe',
              title: 'Un patrimoine énigmatique',
              blocks: [
                b('la-plaine-jarres', 'Plaine des Jarres', -500, 'Reconnaître le site mégalithique', 8, [103.2, 19.4]),
              ],
            }],
          },
        ],
      },
      {
        id: 'la-lan-xang',
        title: 'Lan Xang',
        from: 1353,
        to: 1707,
        chapters: [
          {
            id: 'la-lan-xang-fondation',
            title: 'La fondation',
            axes: [{
              id: 'la-lan-xang-fondation-axe',
              title: 'Fa Ngum',
              blocks: [
                b('la-lan-xang', 'Lan Xang', 1353, 'Situer le royaume fondateur', 10, [102.13, 19.89]),
                b('la-fa-ngum', 'Fa Ngum', 1353, 'Identifier le fondateur du royaume', 8),
              ],
            }],
          },
          {
            id: 'la-lan-xang-bouddhisme',
            title: 'Le bouddhisme d’État',
            axes: [{
              id: 'la-lan-xang-bouddhisme-axe',
              title: 'Luang Prabang',
              blocks: [
                b('la-bouddhisme', 'Bouddhisme au Laos', 1400, 'Comprendre la religion du royaume', 9),
              ],
            }],
          },
        ],
      },
      {
        id: 'la-royaumes',
        title: 'Les royaumes divisés',
        from: 1707,
        to: 1893,
        chapters: [
          {
            id: 'la-royaumes-luang',
            title: 'Luang Prabang',
            axes: [{
              id: 'la-royaumes-luang-axe',
              title: 'Le nord',
              blocks: [
                b('la-luang-prabang', 'Royaume de Luang Prabang', 1707, 'Situer le royaume du nord', 9, [102.13, 19.89]),
              ],
            }],
          },
          {
            id: 'la-royaumes-vientiane',
            title: 'Vientiane',
            axes: [{
              id: 'la-royaumes-vientiane-axe',
              title: 'Le royaume du centre',
              blocks: [
                b('la-vientiane-royaume', 'Royaume de Vientiane', 1707, 'Situer le royaume du centre', 9, [102.6, 17.97]),
                b('la-anouvong', 'Anouvong', 1805, 'Reconnaître le roi qui résiste au Siam', 9),
              ],
            }],
          },
        ],
      },
      {
        id: 'la-protectorat',
        title: 'Le protectorat français',
        from: 1893,
        to: 1953,
        chapters: [
          {
            id: 'la-protectorat-traite',
            title: 'Le traité de 1893',
            axes: [{
              id: 'la-protectorat-traite-axe',
              title: 'Sous tutelle',
              blocks: [
                b('la-protectorat-francais', 'Protectorat français du Laos', 1893, 'Comprendre le passage sous tutelle', 10, [102.6, 17.97]),
                b('la-indochine', 'Indochine française', 1899, 'Situer le Laos dans l’Union indochinoise', 9, [105.85, 21.03]),
              ],
            }],
          },
          {
            id: 'la-protectorat-societe',
            title: 'Une colonie oubliée',
            axes: [{
              id: 'la-protectorat-societe-axe',
              title: 'Peu peuplée',
              blocks: [
                b('la-laos', 'Laos', 1950, 'Décrire le pays et son relief', 10, [102.6, 17.97]),
              ],
            }],
          },
        ],
      },
      {
        id: 'la-guerre',
        title: "L'indépendance et la guerre secrète",
        from: 1945,
        to: 1975,
        chapters: [
          {
            id: 'la-guerre-pathet',
            title: 'Le Pathet Lao',
            axes: [{
              id: 'la-guerre-pathet-axe',
              title: 'La guérilla communiste',
              blocks: [
                b('la-pathet-lao', 'Pathet Lao', 1950, 'Reconnaître le mouvement communiste', 9),
                b('la-guerre-civile', 'Guerre civile laotienne', 1959, 'Comprendre le conflit des années 1960', 10),
              ],
            }],
          },
          {
            id: 'la-guerre-piste',
            title: 'La piste Hô Chi Minh',
            axes: [{
              id: 'la-guerre-piste-axe',
              title: 'Un pays traversé',
              blocks: [
                b('la-piste', 'Piste Hô Chi Minh', 1965, 'Comprendre le rôle stratégique du Laos', 9, [105.0, 16.0]),
              ],
            }],
          },
        ],
      },
      {
        id: 'la-rdp',
        title: 'La République démocratique populaire',
        from: 1975,
        to: 2026,
        chapters: [
          {
            id: 'la-rdp-prise',
            title: 'La prise du pouvoir',
            axes: [{
              id: 'la-rdp-prise-axe',
              title: '1975',
              blocks: [
                b('la-souphanouvong', 'Souphanouvong', 1975, 'Identifier le premier président', 8),
                b('la-kaysone', 'Kaysone Phomvihane', 1975, 'Identifier le dirigeant du parti', 8),
              ],
            }],
          },
          {
            id: 'la-rdp-regime',
            title: 'Le régime',
            axes: [{
              id: 'la-rdp-regime-axe',
              title: 'Un parti unique',
              blocks: [
                b('la-rdp', 'République démocratique populaire lao', 1975, 'Décrire le régime politique', 9, [102.6, 17.97]),
              ],
            }],
          },
          {
            id: 'la-rdp-ouverture',
            title: 'L’ouverture',
            axes: [{
              id: 'la-rdp-ouverture-axe',
              title: 'Le voisinage',
              blocks: [
                b('la-asean', "Association des nations de l'Asie du Sud-Est", 1997, 'Situer l’entrée dans l’ASEAN', 9),
                b('la-vientiane', 'Vientiane', 2000, 'Reconnaître la capitale', 8, [102.6, 17.97]),
              ],
            }],
          },
        ],
      },
    ],
  },
  {
    slug: 'thailande',
    title: 'Histoire de la Thaïlande',
    subtitle: 'De Sukhothaï au royaume contemporain',
    modules: [
      {
        id: 'th-origines',
        title: 'Les origines',
        from: -1000,
        to: 1238,
        chapters: [
          {
            id: 'th-origines-peuplement',
            title: 'Le pays thaï',
            axes: [{
              id: 'th-origines-peuplement-axe',
              title: 'Avant les royaumes',
              blocks: [
                b('th-histoire', 'Histoire de la Thaïlande', -500, 'Comprendre les grandes périodes', 11, [100.5, 13.75]),
              ],
            }],
          },
          {
            id: 'th-origines-mekong',
            title: 'Le fleuve',
            axes: [{
              id: 'th-origines-mekong-axe',
              title: 'Un axe de peuplement',
              blocks: [
                b('th-mekong', 'Mékong', -500, 'Situer le fleuve structurant', 9, [105.0, 16.0]),
              ],
            }],
          },
        ],
      },
      {
        id: 'th-sukhothai',
        title: 'Sukhothaï',
        from: 1238,
        to: 1438,
        chapters: [
          {
            id: 'th-sukhothai-royaume',
            title: 'Le premier royaume thaï',
            axes: [{
              id: 'th-sukhothai-royaume-axe',
              title: 'L’écriture et la loi',
              blocks: [
                b('th-sukhothai', 'Royaume de Sukhothaï', 1238, 'Situer le premier royaume thaï', 10, [99.82, 17.01]),
              ],
            }],
          },
        ],
      },
      {
        id: 'th-ayutthaya',
        title: 'Ayutthaya',
        from: 1351,
        to: 1767,
        chapters: [
          {
            id: 'th-ayutthaya-royaume',
            title: 'La capitale marchande',
            axes: [{
              id: 'th-ayutthaya-royaume-axe',
              title: 'Quatre siècles de puissance',
              blocks: [
                b('th-ayutthaya', "Royaume d'Ayutthaya", 1351, 'Comprendre la puissance d’Ayutthaya', 11, [100.58, 14.35]),
              ],
            }],
          },
          {
            id: 'th-ayutthaya-chute',
            title: 'La chute',
            axes: [{
              id: 'th-ayutthaya-chute-axe',
              title: '1767',
              blocks: [
                b('th-bangkok', 'Bangkok', 1767, 'Comprendre la refondation de la capitale', 9, [100.5, 13.75]),
              ],
            }],
          },
        ],
      },
      {
        id: 'th-bangkok',
        title: 'Thonburi et Bangkok',
        from: 1767,
        to: 1851,
        chapters: [
          {
            id: 'th-bangkok-thonburi',
            title: 'Thonburi',
            axes: [{
              id: 'th-bangkok-thonburi-axe',
              title: 'La reconquête',
              blocks: [
                b('th-thonburi', 'Royaume de Thonburi', 1767, 'Situer le royaume éphémère', 9, [100.48, 13.72]),
              ],
            }],
          },
          {
            id: 'th-bangkok-chakri',
            title: 'Les Chakri',
            axes: [{
              id: 'th-bangkok-chakri-axe',
              title: 'La dynastie régnante',
              blocks: [
                b('th-chakri', 'Dynastie Chakri', 1782, 'Reconnaître la dynastie actuelle', 10, [100.5, 13.75]),
              ],
            }],
          },
        ],
      },
      {
        id: 'th-modernisation',
        title: 'La modernisation',
        from: 1851,
        to: 1932,
        chapters: [
          {
            id: 'th-modernisation-chulalongkorn',
            title: 'Chulalongkorn',
            axes: [{
              id: 'th-modernisation-chulalongkorn-axe',
              title: 'Réformer sans coloniser',
              blocks: [
                b('th-chulalongkorn', 'Chulalongkorn', 1868, 'Comprendre la réforme du royaume', 11, [100.5, 13.75]),
                b('th-monarchie', 'Monarchie thaïlandaise', 1900, 'Situer le rôle de la monarchie', 9),
              ],
            }],
          },
        ],
      },
      {
        id: 'th-1932',
        title: '1932 et la guerre',
        from: 1932,
        to: 1945,
        chapters: [
          {
            id: 'th-1932-revolution',
            title: 'La révolution',
            axes: [{
              id: 'th-1932-revolution-axe',
              title: 'La fin de la monarchie absolue',
              blocks: [
                b('th-revolution-1932', 'Révolution siamoise de 1932', 1932, 'Comprendre le passage constitutionnel', 10, [100.5, 13.75]),
              ],
            }],
          },
          {
            id: 'th-1932-guerre',
            title: 'La guerre',
            axes: [{
              id: 'th-1932-guerre-axe',
              title: 'Un pays sous influence',
              blocks: [
                b('th-phibun', 'Plaek Phibunsongkhram', 1938, 'Identifier le dirigeant nationaliste', 9),
                b('th-guerre-franco', 'Guerre franco-thaïlandaise', 1940, 'Comprendre le conflit de 1940', 9),
                b('th-seconde-guerre', 'Thaïlande pendant la Seconde Guerre mondiale', 1941, 'Comprendre l’alliance avec le Japon', 10),
              ],
            }],
          },
        ],
      },
      {
        id: 'th-guerre-froide',
        title: 'La guerre froide et le développement',
        from: 1945,
        to: 1997,
        chapters: [
          {
            id: 'th-guerre-froide-croissance',
            title: 'Les tigres',
            axes: [{
              id: 'th-guerre-froide-croissance-axe',
              title: 'Une croissance rapide',
              blocks: [
                b('th-tigres', 'Tigres asiatiques', 1980, 'Comprendre l’industrialisation', 10),
              ],
            }],
          },
          {
            id: 'th-guerre-froide-roi',
            title: 'Le roi Bhumibol',
            axes: [{
              id: 'th-guerre-froide-roi-axe',
              title: 'Un règne long',
              blocks: [
                b('th-bhumibol', 'Bhumibol Adulyadej', 1946, 'Situer le souverain du développement', 10, [100.5, 13.75]),
              ],
            }],
          },
        ],
      },
      {
        id: 'th-crises',
        title: 'Crises et coups d’État',
        from: 1973,
        to: 2026,
        chapters: [
          {
            id: 'th-crises-1976',
            title: 'La répression',
            axes: [{
              id: 'th-crises-1976-axe',
              title: 'Thammasat',
              blocks: [
                b('th-thammasat', "Massacre de l'université Thammasat", 1976, 'Comprendre la violence politique', 8, [100.5, 13.75]),
              ],
            }],
          },
          {
            id: 'th-crises-1997',
            title: 'La crise financière',
            axes: [{
              id: 'th-crises-1997-axe',
              title: '1997',
              blocks: [
                b('th-crise-1997', 'Crise financière asiatique de 1997', 1997, 'Comprendre la crise régionale', 10),
              ],
            }],
          },
          {
            id: 'th-crises-2014',
            title: 'Le coup d’État de 2014',
            axes: [{
              id: 'th-crises-2014-axe',
              title: 'L’armée au pouvoir',
              blocks: [
                b('th-coup-2014', "Coup d'État de 2014 en Thaïlande", 2014, 'Situer la reprise en main militaire', 9, [100.5, 13.75]),
              ],
            }],
          },
        ],
      },
    ],
  },
];

for (const country of COUNTRIES) {
  let blocks = 0;
  for (const module of country.modules) {
    for (const chapter of module.chapters) {
      for (const axis of chapter.axes) {
        for (const block of axis.blocks) blocks += 1;
      }
    }
  }
  const payload = {
    slug: country.slug,
    title: country.title,
    subtitle: country.subtitle,
    version: 1,
    modules: country.modules.map((module) => ({
      id: module.id,
      title: module.title,
      from: module.from,
      to: module.to,
      chapters: module.chapters.map((chapter) => ({
        id: chapter.id,
        title: chapter.title,
        axes: chapter.axes.map((axis) => ({
          id: axis.id,
          title: axis.title,
          blocks: axis.blocks.map((block) => ({
            id: block.id,
            title: block.title,
            lang: 'fr',
            minutes: block.minutes,
            objective: block.objective,
            focus: { year: block.year, ...(block.place ? { place: block.place } : {}) },
          })),
        })),
      })),
    })),
  };
  const target = path.join('content', 'parcours', `${country.slug}.json`);
  await writeFile(target, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`${country.slug} : ${String(blocks)} blocs → ${target}`);
}
