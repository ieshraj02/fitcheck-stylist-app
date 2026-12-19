// A sample wardrobe with illustrated garments so a new user can explore every
// feature before photographing their own clothes. Drawn as SVG in code: no
// external assets, works offline.

import { lchToHex, toLch } from './color';
import { subtypeOf } from './catalog';
import type { ClothingItem, Category, Fit, Pattern, Season, WearEvent } from './types';

type Shape =
  | 'tee'
  | 'longsleeve'
  | 'shirt'
  | 'knit'
  | 'hoodie'
  | 'polo'
  | 'trousers'
  | 'jeans'
  | 'shorts'
  | 'coat'
  | 'blazer'
  | 'bomber'
  | 'sneaker'
  | 'loafer'
  | 'boot'
  | 'runner'
  | 'belt'
  | 'watch'
  | 'tote'
  | 'dress';

const shade = (hex: string, dL: number) => {
  const c = toLch(hex);
  return lchToHex({ ...c, L: Math.max(0.05, Math.min(0.98, c.L + dL)) });
};

function patternDefs(pattern: Pattern, base: string, accent?: string) {
  const a = accent ?? shade(base, toLch(base).L > 0.5 ? -0.35 : 0.35);
  if (pattern === 'striped')
    return {
      defs: `<pattern id="p" width="14" height="14" patternUnits="userSpaceOnUse"><rect width="14" height="14" fill="${base}"/><rect width="14" height="5" fill="${a}"/></pattern>`,
      fill: 'url(#p)',
    };
  if (pattern === 'checked')
    return {
      defs: `<pattern id="p" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="20" height="20" fill="${base}"/><rect width="20" height="6" fill="${a}" opacity=".55"/><rect width="6" height="20" fill="${a}" opacity=".55"/></pattern>`,
      fill: 'url(#p)',
    };
  return { defs: '', fill: base };
}

export function garmentSVG(shape: Shape, hex: string, pattern: Pattern = 'solid', accent?: string): string {
  const { defs, fill } = patternDefs(pattern, hex, accent);
  const line = shade(hex, toLch(hex).L > 0.5 ? -0.14 : 0.12);
  const dark = shade(hex, -0.12);
  const s = `stroke="${line}" stroke-width="1.6" stroke-linejoin="round"`;
  const seamOf = (color: string) => `fill="none" stroke="${color}" stroke-width="1.4" stroke-linecap="round"`;
  const seam = seamOf(line);
  let body = '';
  switch (shape) {
    case 'tee':
      body = `<path d="M62 34 L84 24 Q100 38 116 24 L138 34 L172 66 L152 90 L140 78 L140 214 L60 214 L60 78 L48 90 L28 66 Z" fill="${fill}" ${s}/><path d="M84 24 Q100 44 116 24" ${seam}/>`;
      break;
    case 'longsleeve':
    case 'knit':
      body =
        `<path d="M62 32 L84 24 Q100 36 116 24 L138 32 L166 70 L180 176 L160 180 L146 96 L144 214 L56 214 L54 96 L40 180 L20 176 L34 70 Z" fill="${fill}" ${s}/><path d="M84 24 Q100 42 116 24" ${seam}/>` +
        (shape === 'knit'
          ? `<path d="M58 204 H142 M24 168 L42 170 M158 170 L176 168" ${seam} stroke-dasharray="2 3"/><path d="M84 25 Q100 48 116 25" fill="none" stroke="${line}" stroke-width="3" stroke-linecap="round" opacity=".5"/>`
          : '');
      break;
    case 'shirt':
      body = `<path d="M62 32 L84 22 L100 34 L116 22 L138 32 L166 70 L180 176 L160 180 L146 96 L144 216 L56 216 L54 96 L40 180 L20 176 L34 70 Z" fill="${fill}" ${s}/><path d="M84 22 L92 44 L100 34 L108 44 L116 22" fill="${fill}" ${s}/><path d="M100 36 V214" ${seam}/><g fill="${line}"><circle cx="104" cy="60" r="1.8"/><circle cx="104" cy="92" r="1.8"/><circle cx="104" cy="124" r="1.8"/><circle cx="104" cy="156" r="1.8"/><circle cx="104" cy="188" r="1.8"/></g>`;
      break;
    case 'polo':
      body = `<path d="M62 34 L84 24 L100 34 L116 24 L138 34 L172 66 L152 90 L140 78 L140 214 L60 214 L60 78 L48 90 L28 66 Z" fill="${fill}" ${s}/><path d="M84 24 L92 42 L100 34 L108 42 L116 24" fill="${fill}" ${s}/><path d="M100 36 V70" ${seam}/><g fill="${line}"><circle cx="103" cy="48" r="1.6"/><circle cx="103" cy="62" r="1.6"/></g>`;
      break;
    case 'hoodie':
      body = `<path d="M62 40 L74 22 Q100 2 126 22 L138 40 L166 74 L180 180 L160 184 L146 100 L144 216 L56 216 L54 100 L40 184 L20 180 L34 74 Z" fill="${fill}" ${s}/><path d="M78 28 Q100 56 122 28" ${seam}/><path d="M72 150 H128 L120 186 H80 Z" fill="none" stroke="${line}" stroke-width="1.4"/><path d="M94 46 V74 M106 46 V74" ${seam}/>`;
      break;
    case 'trousers':
    case 'jeans':
      body =
        `<path d="M62 16 L138 16 L148 224 L110 224 L100 82 L90 224 L52 224 Z" fill="${fill}" ${s}/><path d="M62 28 H138" ${seam}/><path d="M100 28 V70" ${seam}/>` +
        (shape === 'jeans'
          ? `<path d="M70 34 Q76 54 92 54 M130 34 Q124 54 108 54" ${seamOf(shade(hex, 0.25))} stroke-dasharray="3 2"/>`
          : `<path d="M80 30 L76 220 M120 30 L124 220" ${seam} opacity=".55"/>`);
      break;
    case 'shorts':
      body = `<path d="M58 44 L142 44 L154 152 L108 156 L100 100 L92 156 L46 152 Z" fill="${fill}" ${s}/><path d="M58 56 H142 M100 56 V92" ${seam}/>`;
      break;
    case 'coat':
      body = `<path d="M64 26 L86 18 L100 60 L114 18 L136 26 L166 66 L182 192 L162 196 L148 100 L150 232 L50 232 L52 100 L38 196 L18 192 L34 66 Z" fill="${fill}" ${s}/><path d="M86 18 L76 70 L100 102 M114 18 L124 70 L100 102" fill="none" stroke="${dark}" stroke-width="2"/><path d="M100 102 V230" ${seam}/><g fill="${dark}"><circle cx="90" cy="130" r="3"/><circle cx="90" cy="166" r="3"/><circle cx="110" cy="130" r="3"/><circle cx="110" cy="166" r="3"/></g>`;
      break;
    case 'blazer':
      body = `<path d="M64 28 L86 20 L100 70 L114 20 L136 28 L166 68 L180 178 L160 182 L148 100 L148 206 L52 206 L52 100 L40 182 L20 178 L34 68 Z" fill="${fill}" ${s}/><path d="M86 20 L74 74 L100 120 M114 20 L126 74 L100 120" fill="none" stroke="${dark}" stroke-width="2"/><path d="M100 120 V204" ${seam}/><circle cx="100" cy="140" r="3" fill="${dark}"/><path d="M62 160 H84 M116 160 H138" ${seam}/>`;
      break;
    case 'bomber':
      body = `<path d="M64 30 L86 22 Q100 30 114 22 L136 30 L168 72 L178 172 L156 176 L146 100 L144 192 L56 192 L54 100 L44 176 L22 172 L32 72 Z" fill="${fill}" ${s}/><rect x="54" y="186" width="92" height="14" rx="4" fill="${dark}"/><path d="M100 30 V190" ${seam}/><path d="M86 22 Q100 36 114 22" fill="none" stroke="${dark}" stroke-width="5"/>`;
      break;
    case 'dress':
      body = `<path d="M74 24 L86 20 Q100 34 114 20 L126 24 L130 92 Q128 100 124 106 L164 226 L36 226 L76 106 Q72 100 70 92 Z" fill="${fill}" ${s}/><path d="M72 104 H128" ${seam}/>`;
      break;
    case 'sneaker':
      body = `<path d="M20 152 L22 120 Q46 110 70 102 L96 88 Q114 98 136 108 L174 120 Q188 128 186 142 L186 152 Z" fill="${fill}" ${s}/><rect x="16" y="148" width="174" height="16" rx="6" fill="#F4F2EC" stroke="#D8D3C8" stroke-width="1.5"/><path d="M80 100 L96 118 M90 95 L106 114 M100 92 L116 110" ${seam}/>`;
      break;
    case 'runner':
      body = `<path d="M20 150 L24 118 Q46 106 70 98 L96 84 Q120 96 140 106 L176 120 Q190 128 186 142 L186 150 Z" fill="${fill}" ${s}/><path d="M14 146 Q100 180 192 146 L190 162 Q100 186 16 162 Z" fill="#EDEDED" stroke="#CFCFCF" stroke-width="1.5"/><path d="M50 132 Q100 112 150 128" fill="none" stroke="${shade(hex, 0.35)}" stroke-width="4"/>`;
      break;
    case 'loafer':
      body = `<path d="M18 152 L20 132 Q60 118 100 114 Q150 112 178 126 Q190 134 188 148 L188 152 Z" fill="${fill}" ${s}/><rect x="14" y="150" width="178" height="10" rx="4" fill="${dark}"/><path d="M96 118 Q120 108 150 116" fill="none" stroke="${dark}" stroke-width="3"/><path d="M104 122 H140" ${seam}/>`;
      break;
    case 'boot':
      body = `<path d="M40 152 L40 40 L96 40 L98 112 Q150 110 180 126 Q192 134 190 148 L190 152 Z" fill="${fill}" ${s}/><rect x="36" y="150" width="158" height="12" rx="4" fill="${dark}"/><path d="M62 44 V110 Q66 118 74 116 Q82 112 84 104 V44" fill="${shade(hex, 0.06)}" stroke="${line}" stroke-width="1.4"/>`;
      break;
    case 'belt':
      body = `<rect x="14" y="106" width="172" height="26" rx="6" fill="${fill}" ${s}/><rect x="20" y="102" width="34" height="34" rx="4" fill="none" stroke="#B8A88A" stroke-width="5"/><g fill="${dark}"><circle cx="110" cy="119" r="2.5"/><circle cx="126" cy="119" r="2.5"/><circle cx="142" cy="119" r="2.5"/></g>`;
      break;
    case 'watch':
      body = `<rect x="84" y="20" width="32" height="200" rx="10" fill="${fill}" ${s}/><circle cx="100" cy="120" r="40" fill="#C9C9C9" stroke="#9C9C9C" stroke-width="3"/><circle cx="100" cy="120" r="32" fill="#F7F6F2"/><path d="M100 120 V98 M100 120 L114 128" stroke="#222" stroke-width="2.5" stroke-linecap="round"/>`;
      break;
    case 'tote':
      body = `<path d="M74 92 Q74 40 100 40 Q126 40 126 92" fill="none" stroke="${dark}" stroke-width="6"/><path d="M42 88 H158 L170 216 H30 Z" fill="${fill}" ${s}/><path d="M42 104 H158" ${seam}/>`;
      break;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 240" width="600" height="720"><defs>${defs}</defs><rect width="200" height="240" fill="#F6F2EA"/><ellipse cx="100" cy="232" rx="70" ry="4" fill="#000" opacity=".05"/>${body}</svg>`;
}

interface SampleDef {
  key: string;
  name: string;
  category: Category;
  subtype: string;
  shape: Shape;
  hex: string;
  accent?: string;
  pattern?: Pattern;
  material: string;
  fit?: Fit;
  price?: number;
  brand?: string;
  rating?: number;
  favorite?: boolean;
  seasons?: Season[];
}

const DEFS: SampleDef[] = [
  {
    key: 'oxford-white',
    name: 'White Oxford shirt',
    category: 'top',
    subtype: 'oxford-shirt',
    shape: 'shirt',
    hex: '#F5F3EE',
    material: 'cotton',
    price: 65,
    rating: 5,
    favorite: true,
  },
  {
    key: 'knit-navy',
    name: 'Navy merino crewneck',
    category: 'top',
    subtype: 'knit',
    shape: 'knit',
    hex: '#22304D',
    material: 'wool',
    price: 90,
    rating: 4,
  },
  {
    key: 'knit-cream',
    name: 'Cream cable knit',
    category: 'top',
    subtype: 'knit',
    shape: 'knit',
    hex: '#EAE0C8',
    material: 'wool',
    fit: 'relaxed',
    price: 120,
    rating: 5,
    favorite: true,
  },
  {
    key: 'tee-white',
    name: 'White heavyweight tee',
    category: 'top',
    subtype: 'tshirt',
    shape: 'tee',
    hex: '#F7F7F4',
    material: 'cotton',
    price: 30,
    rating: 4,
  },
  {
    key: 'tee-black',
    name: 'Black tee',
    category: 'top',
    subtype: 'tshirt',
    shape: 'tee',
    hex: '#171717',
    material: 'cotton',
    price: 28,
    rating: 4,
  },
  {
    key: 'breton',
    name: 'Breton striped top',
    category: 'top',
    subtype: 'tshirt',
    shape: 'longsleeve',
    hex: '#F4F1EA',
    accent: '#1F2A44',
    pattern: 'striped',
    material: 'cotton',
    price: 55,
    rating: 3,
  },
  {
    key: 'linen-blue',
    name: 'Sky linen shirt',
    category: 'top',
    subtype: 'linen-shirt',
    shape: 'shirt',
    hex: '#A9C6E0',
    material: 'linen',
    price: 70,
    rating: 4,
    seasons: ['spring', 'summer'],
  },
  {
    key: 'overshirt-olive',
    name: 'Olive overshirt',
    category: 'top',
    subtype: 'overshirt',
    shape: 'shirt',
    hex: '#5E6338',
    material: 'cotton',
    fit: 'relaxed',
    price: 85,
    rating: 4,
  },
  {
    key: 'polo-burgundy',
    name: 'Burgundy knit polo',
    category: 'top',
    subtype: 'polo',
    shape: 'polo',
    hex: '#6A2432',
    material: 'knit',
    price: 75,
    rating: 3,
  },
  {
    key: 'sweat-grey',
    name: 'Grey sweatshirt',
    category: 'top',
    subtype: 'sweatshirt',
    shape: 'knit',
    hex: '#A3A39F',
    material: 'jersey',
    fit: 'oversized',
    price: 50,
    rating: 3,
  },
  {
    key: 'gym-top',
    name: 'Black training tee',
    category: 'top',
    subtype: 'sport-top',
    shape: 'tee',
    hex: '#222326',
    material: 'synthetic',
    price: 25,
    rating: 3,
  },
  {
    key: 'jeans-indigo',
    name: 'Indigo slim jeans',
    category: 'bottom',
    subtype: 'jeans',
    shape: 'jeans',
    hex: '#27344F',
    material: 'denim',
    fit: 'slim',
    price: 95,
    rating: 5,
    favorite: true,
  },
  {
    key: 'jeans-light',
    name: 'Light-wash straight jeans',
    category: 'bottom',
    subtype: 'jeans',
    shape: 'jeans',
    hex: '#8EA8C3',
    material: 'denim',
    fit: 'relaxed',
    price: 80,
    rating: 3,
  },
  {
    key: 'chinos-stone',
    name: 'Stone chinos',
    category: 'bottom',
    subtype: 'chinos',
    shape: 'trousers',
    hex: '#C9B590',
    material: 'cotton',
    price: 70,
    rating: 4,
  },
  {
    key: 'trousers-charcoal',
    name: 'Charcoal wool trousers',
    category: 'bottom',
    subtype: 'trousers',
    shape: 'trousers',
    hex: '#3B4047',
    material: 'wool',
    price: 140,
    rating: 4,
  },
  {
    key: 'shorts-navy',
    name: 'Navy chino shorts',
    category: 'bottom',
    subtype: 'shorts',
    shape: 'shorts',
    hex: '#25314F',
    material: 'cotton',
    price: 45,
    rating: 3,
  },
  {
    key: 'gym-shorts',
    name: 'Grey training shorts',
    category: 'bottom',
    subtype: 'sport-shorts',
    shape: 'shorts',
    hex: '#5B5E63',
    material: 'synthetic',
    price: 25,
    rating: 3,
  },
  {
    key: 'coat-camel',
    name: 'Camel overcoat',
    category: 'outerwear',
    subtype: 'overcoat',
    shape: 'coat',
    hex: '#BE966A',
    material: 'wool',
    price: 320,
    rating: 5,
    favorite: true,
  },
  {
    key: 'blazer-navy',
    name: 'Navy blazer',
    category: 'outerwear',
    subtype: 'blazer',
    shape: 'blazer',
    hex: '#212B45',
    material: 'wool',
    price: 240,
    rating: 4,
  },
  {
    key: 'bomber-black',
    name: 'Black bomber',
    category: 'outerwear',
    subtype: 'bomber',
    shape: 'bomber',
    hex: '#1C1D1F',
    material: 'synthetic',
    price: 110,
    rating: 3,
  },
  {
    key: 'sneaker-white',
    name: 'White leather sneakers',
    category: 'shoes',
    subtype: 'sneakers',
    shape: 'sneaker',
    hex: '#F3F1EC',
    material: 'leather',
    price: 130,
    rating: 5,
    favorite: true,
  },
  {
    key: 'loafer-brown',
    name: 'Dark brown loafers',
    category: 'shoes',
    subtype: 'loafers',
    shape: 'loafer',
    hex: '#4A2D20',
    material: 'leather',
    price: 190,
    rating: 4,
  },
  {
    key: 'chelsea-black',
    name: 'Black Chelsea boots',
    category: 'shoes',
    subtype: 'chelsea-boots',
    shape: 'boot',
    hex: '#18181A',
    material: 'leather',
    price: 210,
    rating: 4,
  },
  {
    key: 'runner-grey',
    name: 'Grey running shoes',
    category: 'shoes',
    subtype: 'running-shoes',
    shape: 'runner',
    hex: '#7D8289',
    material: 'synthetic',
    price: 110,
    rating: 3,
  },
  {
    key: 'belt-brown',
    name: 'Brown leather belt',
    category: 'accessory',
    subtype: 'belt',
    shape: 'belt',
    hex: '#4F3022',
    material: 'leather',
    price: 45,
    rating: 4,
  },
  {
    key: 'watch-steel',
    name: 'Steel watch, brown strap',
    category: 'accessory',
    subtype: 'watch',
    shape: 'watch',
    hex: '#5A3A28',
    material: 'metal',
    price: 250,
    rating: 5,
  },
  {
    key: 'tote-black',
    name: 'Black canvas tote',
    category: 'bag',
    subtype: 'tote',
    shape: 'tote',
    hex: '#1E1E1E',
    material: 'canvas',
    price: 40,
    rating: 3,
  },
];

export interface SampleWardrobe {
  items: ClothingItem[];
  svgs: Record<string, string>;
  wears: WearEvent[];
}

export function sampleWardrobe(now = Date.now()): SampleWardrobe {
  const svgs: Record<string, string> = {};
  const items: ClothingItem[] = DEFS.map((d, i) => {
    const sub = subtypeOf(d.subtype, d.category);
    const id = `sample-${d.key}`;
    svgs[id] = garmentSVG(d.shape, d.hex, d.pattern ?? 'solid', d.accent);
    const colors = d.accent
      ? [
          { hex: d.hex, share: 0.6 },
          { hex: d.accent, share: 0.4 },
        ]
      : [{ hex: d.hex, share: 1 }];
    return {
      id,
      updatedAt: now,
      createdAt: now - (DEFS.length - i) * 86400000 * 3,
      name: d.name,
      category: d.category,
      subtype: d.subtype,
      colors,
      pattern: d.pattern ?? 'solid',
      material: d.material,
      styles: sub.styles.slice(0, 4),
      fit: d.fit ?? 'regular',
      seasons: d.seasons ?? sub.seasons,
      brand: undefined,
      price: d.price,
      rating: d.rating ?? 3,
      favorite: !!d.favorite,
      source: 'sample',
    };
  });
  // A month of plausible wear history so Wardrobe Intelligence has something to show.
  const rotations = [
    ['oxford-white', 'jeans-indigo', 'sneaker-white'],
    ['knit-navy', 'chinos-stone', 'loafer-brown', 'belt-brown'],
    ['tee-white', 'jeans-indigo', 'sneaker-white'],
    ['oxford-white', 'trousers-charcoal', 'loafer-brown', 'blazer-navy'],
    ['knit-cream', 'jeans-indigo', 'chelsea-black'],
    ['gym-top', 'gym-shorts', 'runner-grey'],
    ['tee-black', 'jeans-indigo', 'chelsea-black', 'bomber-black'],
    ['overshirt-olive', 'tee-white', 'chinos-stone', 'sneaker-white'],
  ];
  const wears: WearEvent[] = [];
  for (let d = 1; d <= 28; d++) {
    if (d % 4 === 3) continue;
    const r = rotations[(d * 5) % rotations.length];
    const date = new Date(now - d * 86400000).toISOString().slice(0, 10);
    wears.push({ id: `sample-wear-${d}`, updatedAt: now, itemIds: r.map((k) => `sample-${k}`), date });
  }
  return { items, svgs, wears };
}
