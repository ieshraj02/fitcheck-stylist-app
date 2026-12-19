// FITMIND domain model. Pure types — shared by the local engine, storage, sync and UI.

export type Category = 'top' | 'bottom' | 'onepiece' | 'outerwear' | 'shoes' | 'accessory' | 'bag';

export const CATEGORIES: Category[] = ['top', 'bottom', 'onepiece', 'outerwear', 'shoes', 'accessory', 'bag'];

export const CATEGORY_LABEL: Record<Category, string> = {
  top: 'Tops',
  bottom: 'Bottoms',
  onepiece: 'Dresses & one-pieces',
  outerwear: 'Outerwear',
  shoes: 'Shoes',
  accessory: 'Accessories',
  bag: 'Bags',
};

export type Fit = 'slim' | 'regular' | 'relaxed' | 'oversized';
export type Pattern = 'solid' | 'striped' | 'checked' | 'printed' | 'textured';
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export const SEASONS: Season[] = ['spring', 'summer', 'autumn', 'winter'];

export type Aesthetic =
  | 'old-money'
  | 'quiet-luxury'
  | 'minimalist'
  | 'streetwear'
  | 'smart-casual'
  | 'clean-fit'
  | 'korean'
  | 'dark-academia'
  | 'classic-menswear'
  | 'sporty'
  | 'contemporary-luxury'
  | 'casual'
  | 'formal';

export const AESTHETIC_LABEL: Record<Aesthetic, string> = {
  'old-money': 'Old money',
  'quiet-luxury': 'Quiet luxury',
  minimalist: 'Minimalist',
  streetwear: 'Streetwear',
  'smart-casual': 'Smart casual',
  'clean-fit': 'Clean fit',
  korean: 'Korean fashion',
  'dark-academia': 'Dark academia',
  'classic-menswear': 'Classic menswear',
  sporty: 'Sporty',
  'contemporary-luxury': 'Contemporary luxury',
  casual: 'Casual',
  formal: 'Formal',
};

export type Occasion =
  'everyday' | 'university' | 'work' | 'date' | 'party' | 'wedding' | 'gym' | 'casual' | 'formal' | 'holiday';

export const OCCASION_LABEL: Record<Occasion, string> = {
  everyday: 'Everyday',
  university: 'University',
  work: 'Work',
  date: 'Date',
  party: 'Party',
  wedding: 'Wedding',
  gym: 'Gym',
  casual: 'Casual outing',
  formal: 'Formal event',
  holiday: 'Holiday',
};

export type Mood =
  | 'attractive'
  | 'sophisticated'
  | 'masculine'
  | 'approachable'
  | 'professional'
  | 'mysterious'
  | 'relaxed'
  | 'fashion-forward';

export const MOOD_LABEL: Record<Mood, string> = {
  attractive: 'Attractive',
  sophisticated: 'Sophisticated',
  masculine: 'Masculine',
  approachable: 'Approachable',
  professional: 'Professional',
  mysterious: 'Mysterious',
  relaxed: 'Relaxed',
  'fashion-forward': 'Fashion-forward',
};

export interface ColorSwatch {
  hex: string;
  /** Share of the garment's visible pixels, 0..1 */
  share: number;
}

/** Every synced record carries these fields. */
export interface SyncMeta {
  id: string;
  updatedAt: number;
  deleted?: boolean;
  /** Device that made the last change (tie-break for conflict resolution). */
  deviceId?: string;
}

export interface ClothingItem extends SyncMeta {
  name: string;
  category: Category;
  subtype: string;
  colors: ColorSwatch[];
  pattern: Pattern;
  material: string;
  styles: Aesthetic[];
  fit: Fit;
  seasons: Season[];
  brand?: string;
  price?: number;
  rating: number; // 0..5
  favorite: boolean;
  /** Content hash of the clean (background-removed) image in the image store. */
  imageId?: string;
  /** Content hash of the original photo, kept so recognition can be re-run. */
  originalImageId?: string;
  createdAt: number;
  /** Where the attributes came from — shown to the user. */
  source: 'manual' | 'local' | 'gemini' | 'sample';
  confidence?: Partial<Record<'category' | 'pattern' | 'material' | 'fit', number>>;
  notes?: string;
  /** Silhouette/texture descriptor from the photo — lets recognition learn from your corrections. */
  features?: number[];
}

export type Slot = 'top' | 'bottom' | 'onepiece' | 'outerwear' | 'shoes' | 'accessory' | 'bag';

export type Direction = 'safe' | 'elevated' | 'experimental';

export interface Outfit {
  /** Item ids by slot. Either top+bottom or onepiece. */
  items: Partial<Record<Slot, string>>;
  direction?: Direction;
}

export interface SavedOutfit extends SyncMeta, Outfit {
  name: string;
  occasion?: Occasion;
  favorite: boolean;
  createdAt: number;
  source: 'local' | 'gemini' | 'manual';
  notes?: string;
}

export interface CalendarEntry extends SyncMeta {
  date: string; // YYYY-MM-DD
  outfitId?: string;
  outfit?: Outfit;
  occasion?: Occasion;
  title?: string;
  worn: boolean;
}

/** Append-only — conflict-free across devices. */
export interface WearEvent extends SyncMeta {
  itemIds: string[];
  date: string;
  outfitId?: string;
}

export interface Trip extends SyncMeta {
  name: string;
  start: string;
  end: string;
  occasions: Occasion[];
  climate: 'cold' | 'mild' | 'warm' | 'hot';
  packed: string[];
}

export interface ChallengeState extends SyncMeta {
  challengeKey: string;
  completedAt?: number;
  outfit?: Outfit;
}

export type Undertone = 'warm' | 'cool' | 'neutral';
export type ColorSeason = 'spring' | 'summer' | 'autumn' | 'winter';

export interface ColorProfile {
  undertone: Undertone;
  contrast: 'low' | 'medium' | 'high';
  season: ColorSeason;
  skinHex?: string;
  answers: Record<string, string>;
}

export interface StyleProfile extends SyncMeta {
  name?: string;
  onboarded: boolean;
  aesthetics: Aesthetic[];
  /** Learned weights per aesthetic (start from onboarding answers, drift with feedback). */
  aestheticWeights: Partial<Record<Aesthetic, number>>;
  favoriteColors: string[];
  avoidColors: string[];
  fitPreference: Fit | 'mixed';
  inspirations: string;
  desiredLook: Mood[];
  budget: 'low' | 'mid' | 'high' | 'luxury';
  lifestyle: Occasion[];
  experimentation: number; // 0..1
  colorProfile?: ColorProfile;
  /** Learned colour affinities: hex family -> weight. */
  colorAffinity: Record<string, number>;
  /** Weekly snapshots for Style Evolution. */
  history: StyleSnapshot[];
  feedback: { liked: number; disliked: number; saved: number; worn: number };
}

export interface StyleSnapshot {
  week: string; // ISO week start date
  weights: Partial<Record<Aesthetic, number>>;
  topColors: string[];
  experimentation: number;
}

export interface Weather {
  tempC: number;
  feelsLikeC?: number;
  precipitation: number; // mm/h or probability-ish 0..1 scaled
  wind?: number;
  condition: 'clear' | 'cloudy' | 'rain' | 'snow' | 'storm' | 'fog';
  location?: string;
  /** 'season' = no forecast; typical weather for the season was assumed. */
  source: 'live' | 'manual' | 'cached' | 'season';
  fetchedAt?: number;
  /** Range over the hours you'll be out (live forecasts only). */
  dayMinC?: number;
  dayMaxC?: number;
  /** 0..1 */
  rainChance?: number;
  /** Cross-check between independent forecast sources. */
  agreement?: 'agree' | 'disagree' | 'single';
  disagreementC?: number;
  sources?: { name: string; tempC: number; maxC?: number; minC?: number }[];
}

export interface GenerateRequest {
  occasion: Occasion;
  moods: Mood[];
  weather?: Weather;
  season?: Season;
  /** Must include these item ids (One item, five looks). */
  anchorIds?: string[];
  /** Never include these. */
  excludeIds?: string[];
  /** Random seed for variety on regenerate. */
  seed?: number;
  /** Bias towards rarely worn items (Closet Remix). */
  rediscover?: boolean;
  /** Steering from "not quite" feedback (What should I wear today?). */
  steer?: Steer;
}

export interface Steer {
  /** Shifts the occasion's formality window (−1 more casual … +1 dressier). */
  formalityShift?: number;
  /** Degrees added to the felt temperature (+ = dress lighter, − = warmer). */
  warmthShift?: number;
  /** Colour families to avoid (e.g. "navy", "red"). */
  avoidFamilies?: string[];
  /** Item ids never to use in this session. */
  avoidIds?: string[];
  /** Per-item penalty, used to rotate pieces between consecutive looks. */
  penalize?: Record<string, number>;
  /** Core outfit keys already shown. */
  avoidCoreKeys?: string[];
  /** −1 safer … +1 bolder. */
  boldness?: number;
}

export interface ScoreBreakdown {
  color: number;
  proportion: number;
  occasion: number;
  weather: number;
  versatility: number;
  personal: number;
  total: number;
}

export interface Reason {
  kind:
    | 'color'
    | 'contrast'
    | 'proportion'
    | 'occasion'
    | 'weather'
    | 'texture'
    | 'footwear'
    | 'personal'
    | 'warning';
  text: string;
  /** Mild warnings are observations ("a little dressy"), not problems. */
  mild?: boolean;
}

export interface GeneratedOutfit extends Outfit {
  direction: Direction;
  score: ScoreBreakdown;
  reasons: Reason[];
  key: string;
}
