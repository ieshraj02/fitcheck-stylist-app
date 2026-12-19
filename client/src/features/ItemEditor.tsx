import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, saveItem, removeItem, uid } from '../data/store';
import { useOutfitIndex } from '../data/engine';
import { getImage, imageURL } from '../data/images';
import { analysePhoto, reclassify, renderProduct, saveStudio, type StudioState } from '../data/studio';
import { usage } from '../core/engine/insights';
import { subtypesFor, MATERIALS, subtypeOf, SUBTYPE_BY_KEY } from '../core/catalog';
import {
  applyDescription,
  learnedGuess,
  parseDescription,
  suggestNames,
  type LearnedGuess,
} from '../core/identify';
import { colorName } from '../core/color';
import {
  AESTHETIC_LABEL,
  CATEGORIES,
  CATEGORY_LABEL,
  SEASONS,
  type Aesthetic,
  type Category,
  type ClothingItem,
  type Fit,
  type Pattern,
  type Season,
} from '../core/types';
import { Chips, Icon, ItemImage, SourceBadge, Toggle, go, money, toast } from '../ui/kit';
import { PhotoStudio } from '../ui/PhotoStudio';
import { CameraCapture } from '../ui/Camera';
import { geminiReady } from '../ai/gemini';
import { mergeGemini, recognizeWithGemini } from '../ai/tasks';

const blank = (): ClothingItem => ({
  id: uid(),
  updatedAt: Date.now(),
  createdAt: Date.now(),
  name: '',
  category: 'top',
  subtype: 'tshirt',
  colors: [{ hex: '#8E8E8E', share: 1 }],
  pattern: 'solid',
  material: 'cotton',
  styles: [],
  fit: 'regular',
  seasons: ['spring', 'summer', 'autumn', 'winter'],
  rating: 3,
  favorite: false,
  source: 'manual',
});

const labelOf = (key: string) => SUBTYPE_BY_KEY[key]?.label ?? key;

// ---------------------------------------------------------------------------
// "What is it?" — type it, or tap a guess
// ---------------------------------------------------------------------------

export function IdentityField({
  item,
  onChange,
  guesses,
  learned,
  unsure,
}: {
  item: ClothingItem;
  onChange: (i: ClothingItem) => void;
  guesses?: { category: Category; subtype: string }[];
  learned?: LearnedGuess | null;
  unsure?: boolean;
}) {
  const [text, setText] = useState('');
  const [focus, setFocus] = useState(false);
  const parsed = useMemo(() => parseDescription(text), [text]);
  const sugg = focus ? suggestNames(text) : [];
  const apply = (t = text) => {
    const d = parseDescription(t);
    if (!t.trim()) return;
    onChange({ ...applyDescription(item, d), source: item.source === 'gemini' ? 'gemini' : 'manual' });
    setText('');
    setFocus(false);
    toast(d.understood.length ? `Got it: ${d.understood.join(' · ')}` : 'Name saved');
  };
  const chips = (guesses ?? [])
    .filter((g, i, a) => a.findIndex((x) => x.subtype === g.subtype) === i)
    .slice(0, 5);
  return (
    <div className={`identity ${unsure ? 'unsure' : ''}`}>
      <div className="row between" style={{ alignItems: 'baseline' }}>
        <label htmlFor={`what-${item.id}`} className="label">
          {unsure ? 'Not sure what this is — tap one or type it' : 'What is it?'}
        </label>
        {learned && <span className="tiny muted">Matched to your {learned.neighbour}</span>}
      </div>
      {chips.length > 0 && (
        <div className="chips" style={{ marginTop: 8 }}>
          {chips.map((g) => (
            <button
              key={g.subtype}
              className={`chip sm ${item.subtype === g.subtype ? 'on' : ''}`}
              onClick={() => {
                const s = subtypeOf(g.subtype, g.category);
                onChange({
                  ...item,
                  category: s.category,
                  subtype: s.key,
                  name:
                    !item.name || item.name.toLowerCase().includes(labelOf(item.subtype).toLowerCase())
                      ? `${colorName(item.colors[0]?.hex ?? '#888')} ${s.label.toLowerCase()}`
                      : item.name,
                  styles: s.styles.slice(0, 4),
                });
              }}
            >
              {labelOf(g.subtype)}
            </button>
          ))}
        </div>
      )}
      <form
        className="row"
        style={{ marginTop: 10, position: 'relative' }}
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <input
          id={`what-${item.id}`}
          className="input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={() => setFocus(true)}
          onBlur={() => setTimeout(() => setFocus(false), 150)}
          placeholder="Type it: e.g. “navy wool overcoat from COS”"
          autoComplete="off"
          enterKeyHint="done"
        />
        <button className="btn sm" disabled={!text.trim()}>
          Use
        </button>
        {sugg.length > 0 && (
          <div className="suggest">
            {sugg.map((s) => (
              <button
                type="button"
                key={s}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setText(s + ' ')}
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </form>
      {text.trim() && parsed.understood.length > 0 && (
        <div className="row wrap tiny" style={{ marginTop: 8, gap: 6 }}>
          <span className="muted">I’ll set:</span>
          {parsed.understood.map((u) => (
            <span key={u} className="pill">
              {u}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Detail fields (shared by new and existing items)
// ---------------------------------------------------------------------------

function DetailFields({
  it,
  set,
}: {
  it: ClothingItem;
  set: <K extends keyof ClothingItem>(k: K, v: ClothingItem[K]) => void;
}) {
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="field">
        <label htmlFor={`nm-${it.id}`}>Name</label>
        <input
          id={`nm-${it.id}`}
          className="input"
          value={it.name}
          onChange={(e) => set('name', e.target.value)}
          placeholder="e.g. Navy merino crewneck"
        />
      </div>
      <div className="field">
        <label>Category</label>
        <Chips
          small
          options={CATEGORIES}
          labels={CATEGORY_LABEL}
          value={it.category}
          onChange={(v) => {
            const s = subtypesFor(v as Category)[0];
            set('category', v as Category);
            set('subtype', s.key);
          }}
        />
      </div>
      <div className="form-grid">
        <div className="field">
          <label htmlFor={`ty-${it.id}`}>Type</label>
          <select
            id={`ty-${it.id}`}
            className="input"
            value={it.subtype}
            onChange={(e) => set('subtype', e.target.value)}
          >
            {subtypesFor(it.category).map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`mt-${it.id}`}>Material</label>
          <select
            id={`mt-${it.id}`}
            className="input"
            value={it.material}
            onChange={(e) => set('material', e.target.value)}
          >
            {[...new Set([...MATERIALS, it.material])].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`pt-${it.id}`}>Pattern</label>
          <select
            id={`pt-${it.id}`}
            className="input"
            value={it.pattern}
            onChange={(e) => set('pattern', e.target.value as Pattern)}
          >
            {['solid', 'striped', 'checked', 'printed', 'textured'].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`ft-${it.id}`}>Fit</label>
          <select
            id={`ft-${it.id}`}
            className="input"
            value={it.fit}
            onChange={(e) => set('fit', e.target.value as Fit)}
          >
            {['slim', 'regular', 'relaxed', 'oversized'].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </div>
      </div>
      <ColourField it={it} set={set} />
      <div className="field">
        <label>Season</label>
        <Chips
          small
          multi
          options={SEASONS}
          value={it.seasons}
          onChange={(v) => set('seasons', v as Season[])}
        />
      </div>
      <div className="field">
        <label>Style</label>
        <Chips
          small
          multi
          options={Object.keys(AESTHETIC_LABEL) as Aesthetic[]}
          labels={AESTHETIC_LABEL}
          value={it.styles}
          onChange={(v) => set('styles', v as Aesthetic[])}
        />
      </div>
      <div className="form-grid">
        <div className="field">
          <label htmlFor={`br-${it.id}`}>Brand (optional)</label>
          <input
            id={`br-${it.id}`}
            className="input"
            value={it.brand ?? ''}
            onChange={(e) => set('brand', e.target.value || undefined)}
          />
        </div>
        <div className="field">
          <label htmlFor={`pr-${it.id}`}>Price (optional)</label>
          <input
            id={`pr-${it.id}`}
            className="input"
            type="number"
            min="0"
            inputMode="decimal"
            value={it.price ?? ''}
            onChange={(e) => set('price', e.target.value === '' ? undefined : Number(e.target.value))}
          />
        </div>
      </div>
      <div className="row between">
        <div className="field">
          <label>Your rating</label>
          <div className="row" style={{ gap: 2 }} role="radiogroup" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                role="radio"
                aria-checked={it.rating === n}
                onClick={() => set('rating', n)}
                style={{
                  background: 'none',
                  border: 0,
                  fontSize: 24,
                  cursor: 'pointer',
                  color: n <= it.rating ? 'var(--ink)' : 'var(--grey)',
                  padding: 2,
                }}
              >
                ★
              </button>
            ))}
          </div>
        </div>
        <div className="row">
          <span className="small">Favourite</span>
          <Toggle label="Favourite" on={it.favorite} onChange={(v) => set('favorite', v)} />
        </div>
      </div>
      <div className="field">
        <label htmlFor={`nt-${it.id}`}>Notes</label>
        <textarea
          id={`nt-${it.id}`}
          className="input"
          value={it.notes ?? ''}
          onChange={(e) => set('notes', e.target.value || undefined)}
          placeholder="Tailoring, care, where it works best…"
        />
      </div>
    </div>
  );
}

function ColourField({
  it,
  set,
}: {
  it: ClothingItem;
  set: <K extends keyof ClothingItem>(k: K, v: ClothingItem[K]) => void;
}) {
  return (
    <div className="field">
      <label>Colours</label>
      <div className="row wrap">
        {it.colors.map((c, i) => (
          <label
            key={i}
            className="row"
            style={{
              gap: 6,
              border: '1px solid var(--line)',
              borderRadius: 999,
              padding: '4px 10px 4px 4px',
              background: 'var(--card)',
            }}
          >
            <input
              type="color"
              value={c.hex.toLowerCase()}
              onChange={(e) =>
                set(
                  'colors',
                  it.colors.map((x, j) => (j === i ? { ...x, hex: e.target.value.toUpperCase() } : x)),
                )
              }
              style={{
                width: 28,
                height: 28,
                border: 0,
                padding: 0,
                background: 'none',
                borderRadius: '50%',
              }}
              aria-label={`Colour ${i + 1}`}
            />
            <span className="small">
              {colorName(c.hex)}{' '}
              <span className="muted">{i === 0 ? 'main' : `${Math.round(c.share * 100)}%`}</span>
            </span>
            {it.colors.length > 1 && (
              <button
                className="link"
                onClick={(e) => {
                  e.preventDefault();
                  set(
                    'colors',
                    it.colors.filter((_, j) => j !== i),
                  );
                }}
                aria-label="Remove colour"
              >
                ×
              </button>
            )}
          </label>
        ))}
        {it.colors.length < 4 && (
          <button
            className="chip sm"
            onClick={() => set('colors', [...it.colors, { hex: '#FAFAFA', share: 0.2 }])}
          >
            + colour
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Adding clothes: camera / gallery → batch analysis → review queue
// ---------------------------------------------------------------------------

interface Draft {
  key: string;
  item: ClothingItem;
  studio?: StudioState;
  preview?: string;
  learned?: LearnedGuess | null;
  open?: boolean;
  saving?: boolean;
}

export function AddItems() {
  const items = useStore((s) => s.items);
  const [mode, setMode] = useState<'start' | 'camera'>('start');
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [studioFor, setStudioFor] = useState<string | null>(null);
  const camFallback = useRef<HTMLInputElement>(null);
  const galRef = useRef<HTMLInputElement>(null);
  useEffect(() => () => drafts.forEach((d) => d.preview && URL.revokeObjectURL(d.preview)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (key: string, patch: Partial<Draft>) =>
    setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch } : d)));

  const process = async (files: File[]) => {
    setMode('start');
    if (!files.length) return;
    setProgress({ done: 0, total: files.length });
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      try {
        const st = await analysePhoto(f, /^(IMG|PXL|DSC|photo)[-_]/i.test(f.name) ? '' : f.name);
        const r = st.recognition;
        const learned = learnedGuess(r.features, items);
        let item: ClothingItem = {
          ...blank(),
          name: r.name,
          category: r.category,
          subtype: r.subtype,
          colors: r.colors,
          pattern: r.pattern,
          material: r.material,
          styles: r.styles,
          fit: r.fit,
          seasons: r.seasons,
          source: 'local',
          confidence: r.confidence,
          features: r.features,
        };
        // Your own labelled items beat generic shape rules
        if (learned && learned.confidence >= 0.5 && learned.subtype !== r.subtype) {
          const s = subtypeOf(learned.subtype, learned.category);
          item = {
            ...item,
            category: s.category,
            subtype: s.key,
            name: `${colorName(r.colors[0]?.hex ?? '#888')} ${s.label.toLowerCase()}`,
            styles: s.styles.slice(0, 4),
            confidence: { ...item.confidence, category: learned.confidence },
          };
        }
        const preview = URL.createObjectURL(await renderProduct(st));
        setDrafts((ds) => [...ds, { key: uid(), item, studio: st, preview, learned }]);
      } catch {
        toast(`Couldn’t read ${f.name || 'a photo'} — skipped`);
      }
      setProgress({ done: i + 1, total: files.length });
    }
    setProgress(null);
  };

  const saveDraft = async (d: Draft) => {
    update(d.key, { saving: true });
    let item = d.item;
    if (d.studio) {
      const ids = await saveStudio(d.studio);
      item = { ...item, ...ids };
    }
    const name =
      item.name.trim() ||
      `${colorName(item.colors[0]?.hex ?? '#888')} ${subtypeOf(item.subtype, item.category).label.toLowerCase()}`;
    await saveItem({ ...item, name });
    setDrafts((ds) => ds.filter((x) => x.key !== d.key));
  };
  const saveAll = async () => {
    const n = drafts.length;
    for (const d of drafts) await saveDraft(d);
    toast(`${n} piece${n > 1 ? 's' : ''} added to your wardrobe`);
    go('/wardrobe');
  };

  const editing = drafts.find((d) => d.key === studioFor);

  if (mode === 'camera') {
    return (
      <CameraCapture
        onDone={process}
        onCancel={() => setMode('start')}
        onUnavailable={() => {
          setMode('start');
          toast('Live camera unavailable — opening your camera app');
          camFallback.current?.click();
        }}
      />
    );
  }

  return (
    <div className="page">
      <input
        ref={camFallback}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => e.target.files && process([...e.target.files])}
      />
      <input
        ref={galRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => e.target.files && process([...e.target.files])}
      />
      <button
        className="link"
        onClick={() => {
          if (
            !drafts.length ||
            confirm(`Discard ${drafts.length} unsaved piece${drafts.length > 1 ? 's' : ''}?`)
          )
            history.back();
        }}
      >
        ← Back
      </button>
      <h1 style={{ marginTop: 10 }}>{drafts.length ? 'Check your pieces' : 'Add clothes'}</h1>

      {!drafts.length && !progress && (
        <>
          <p className="lede">
            Snap each piece and FITMIND turns it into a clean catalogue photo, reads its colours and works out
            what it is. It all happens on this device.
          </p>
          <div className="grid" style={{ marginTop: 22, maxWidth: 520 }}>
            <button
              className="btn"
              onClick={() => ('mediaDevices' in navigator ? setMode('camera') : camFallback.current?.click())}
            >
              {Icon.camera} Take photos
            </button>
            <button className="btn ghost" onClick={() => galRef.current?.click()}>
              Choose from gallery
            </button>
            <button
              className="btn ghost"
              onClick={() => setDrafts([{ key: uid(), item: blank(), open: true }])}
            >
              No photo — just type what it is
            </button>
          </div>
          <div className="card flat section tips">
            <strong style={{ fontWeight: 500 }}>For the cleanest photos</strong>
            <ul className="small muted">
              <li>Lay it flat on a plain bed, floor or table, or hang it on a door</li>
              <li>Daylight, no flash. Keep the whole piece in frame</li>
              <li>One piece per photo. Several photos at once is fine</li>
            </ul>
          </div>
        </>
      )}

      {progress && (
        <div className="card flat section row" style={{ gap: 14 }}>
          <span className="spinner" />
          <div style={{ flex: 1 }}>
            <div className="small">
              Cleaning up photo {Math.min(progress.done + 1, progress.total)} of {progress.total}…
            </div>
            <div className="bar" style={{ marginTop: 6 }}>
              <i style={{ width: `${(progress.done / progress.total) * 100}%` }} />
            </div>
          </div>
        </div>
      )}

      {drafts.length > 0 && (
        <>
          <p className="lede">
            Tap a guess or type what it is if I got it wrong. Use “Touch up” to tidy the cut-out.
          </p>
          <div className="stack section" style={{ gap: 16 }}>
            {drafts.map((d) => (
              <DraftCard
                key={d.key}
                d={d}
                onChange={(item) => update(d.key, { item })}
                onToggle={() => update(d.key, { open: !d.open })}
                onStudio={() => setStudioFor(d.key)}
                onRemove={() => setDrafts(drafts.filter((x) => x.key !== d.key))}
                onSave={() => saveDraft(d).then(() => toast('Added'))}
              />
            ))}
          </div>
          <div className="save-bar">
            <button className="btn ghost" onClick={() => galRef.current?.click()}>
              + More
            </button>
            <button className="btn" style={{ flex: 1 }} onClick={saveAll} disabled={!!progress}>
              Save {drafts.length > 1 ? `all ${drafts.length}` : ''} to wardrobe
            </button>
          </div>
        </>
      )}

      {editing?.studio && (
        <PhotoStudio
          initial={editing.studio}
          onCancel={() => setStudioFor(null)}
          onDone={async (st) => {
            setStudioFor(null);
            const rec = reclassify(st);
            const preview = URL.createObjectURL(await renderProduct(st));
            if (editing.preview) URL.revokeObjectURL(editing.preview);
            // The mask changed: refresh measured colours & features, keep the user's identity choices
            update(editing.key, {
              studio: { ...st, recognition: rec },
              preview,
              item: { ...editing.item, colors: rec.colors, features: rec.features },
            });
          }}
        />
      )}
    </div>
  );
}

function DraftCard({
  d,
  onChange,
  onToggle,
  onStudio,
  onRemove,
  onSave,
}: {
  d: Draft;
  onChange: (i: ClothingItem) => void;
  onToggle: () => void;
  onStudio: () => void;
  onRemove: () => void;
  onSave: () => void;
}) {
  const it = d.item;
  const [aiBusy, setAiBusy] = useState(false);
  const set = <K extends keyof ClothingItem>(k: K, v: ClothingItem[K]) => onChange({ ...it, [k]: v });
  const rec = d.studio?.recognition;
  const unsure =
    !!rec &&
    rec.confidence.category < 0.5 &&
    !(d.learned && d.learned.confidence >= 0.5) &&
    it.source === 'local';
  const guesses = [
    ...(d.learned ? [{ category: d.learned.category, subtype: d.learned.subtype }] : []),
    ...(rec?.alternatives ?? []),
  ];
  const segWeak = rec && rec.segmentationConfidence < 0.6;
  const enhance = async () => {
    if (!d.studio) return;
    setAiBusy(true);
    const r = await recognizeWithGemini(d.studio.original);
    setAiBusy(false);
    if (!('value' in r)) {
      toast(r.message);
      return;
    }
    onChange({ ...it, ...mergeGemini({ ...d.studio.recognition, colors: it.colors }, r.value) });
  };
  return (
    <article className="card draft">
      <div className="draft-main">
        <div className="draft-img">
          {d.preview ? (
            <img src={d.preview} alt={it.name || 'New piece'} />
          ) : (
            <div className="ph-empty">{Icon.wardrobe}</div>
          )}
          {d.studio && (
            <button className="btn sm light draft-touch" onClick={onStudio}>
              Touch up
            </button>
          )}
        </div>
        <div className="stack" style={{ gap: 10, minWidth: 0 }}>
          <div className="row between" style={{ alignItems: 'flex-start' }}>
            <div style={{ minWidth: 0 }}>
              <div className="draft-name">{it.name || 'New piece'}</div>
              <div className="small muted">
                {CATEGORY_LABEL[it.category]} · {labelOf(it.subtype)} · {it.material}
              </div>
              <div className="row" style={{ gap: 4, marginTop: 6 }}>
                {it.colors.slice(0, 3).map((c) => (
                  <span
                    key={c.hex}
                    className="swatch"
                    style={{ background: c.hex }}
                    title={colorName(c.hex)}
                  />
                ))}
              </div>
            </div>
            <button className="icon-btn" onClick={onRemove} aria-label="Discard">
              {Icon.close}
            </button>
          </div>
          {segWeak && (
            <div className="notice warn tiny">
              <span>
                Busy background — tap <strong>Touch up</strong>, then tap any leftover patches to remove them.
              </span>
            </div>
          )}
          {d.studio?.corrected && (
            <div className="tiny muted">✓ Colour-corrected for the room’s lighting</div>
          )}
        </div>
      </div>
      <IdentityField
        item={it}
        onChange={onChange}
        guesses={guesses}
        learned={d.learned && d.learned.confidence >= 0.5 ? d.learned : null}
        unsure={unsure}
      />
      <div className="row wrap">
        <button className="link" onClick={onToggle}>
          {d.open ? 'Hide details' : 'More details (fit, season, brand, price…)'}
        </button>
        {d.studio && geminiReady() && (
          <button className="btn sm ghost" disabled={aiBusy} onClick={enhance}>
            {aiBusy ? <span className="spinner" /> : '✦'} Identify with Gemini
          </button>
        )}
        <button className="btn sm ghost" style={{ marginLeft: 'auto' }} onClick={onSave} disabled={d.saving}>
          Save this one
        </button>
      </div>
      {d.open && <DetailFields it={it} set={set} />}
    </article>
  );
}

// ---------------------------------------------------------------------------
// Existing item
// ---------------------------------------------------------------------------

export function EditItem({ id }: { id: string }) {
  const item = useStore((s) => s.items.find((i) => i.id === id));
  if (!item)
    return (
      <div className="page">
        <p>Item not found.</p>
        <button className="btn" onClick={() => go('/wardrobe')}>
          Back to wardrobe
        </button>
      </div>
    );
  return <ItemForm key={item.id} initial={item} />;
}

function ItemForm({ initial }: { initial: ClothingItem }) {
  const [it, setIt] = useState<ClothingItem>(initial);
  const [aiBusy, setAiBusy] = useState(false);
  const [studio, setStudio] = useState<StudioState | null>(null);
  const [loadingStudio, setLoadingStudio] = useState(false);
  const wears = useStore((s) => s.wears);
  const { index } = useOutfitIndex();
  const u = usage([it], wears)[0];
  const set = <K extends keyof ClothingItem>(k: K, v: ClothingItem[K]) => setIt((x) => ({ ...x, [k]: v }));
  const dirty = JSON.stringify(it) !== JSON.stringify(initial);

  const openStudio = async () => {
    setLoadingStudio(true);
    try {
      const src =
        (it.originalImageId && (await getImage(it.originalImageId))?.blob) ||
        (it.imageId && (await getImage(it.imageId))?.blob);
      if (!src) {
        toast('No photo to edit');
        return;
      }
      setStudio(await analysePhoto(src, ''));
    } catch {
      toast('Couldn’t open this photo');
    } finally {
      setLoadingStudio(false);
    }
  };
  const replacePhoto = useRef<HTMLInputElement>(null);

  const enhance = async () => {
    setAiBusy(true);
    const src =
      (it.originalImageId && (await getImage(it.originalImageId))?.blob) ||
      (it.imageId && (await getImage(it.imageId))?.blob);
    if (!src) {
      setAiBusy(false);
      toast('No photo to analyse');
      return;
    }
    const r = await recognizeWithGemini(src);
    setAiBusy(false);
    if (!('value' in r)) {
      toast(`${r.message} Keeping the on-device result.`);
      return;
    }
    const st = await analysePhoto(src, '');
    setIt((x) => ({ ...x, ...mergeGemini({ ...st.recognition, colors: x.colors }, r.value) }));
    toast(r.note ?? 'Updated with Gemini — review and save');
  };

  const save = async () => {
    const name =
      it.name.trim() ||
      `${colorName(it.colors[0]?.hex ?? '#888')} ${subtypeOf(it.subtype, it.category).label.toLowerCase()}`;
    await saveItem({ ...it, name });
    toast('Saved');
    go('/wardrobe');
  };

  return (
    <div className="page">
      <button className="link" onClick={() => history.back()}>
        ← Back
      </button>
      <input
        ref={replacePhoto}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          setLoadingStudio(true);
          try {
            setStudio(await analysePhoto(f, ''));
          } finally {
            setLoadingStudio(false);
          }
        }}
      />
      <div className="grid-2" style={{ marginTop: 12, alignItems: 'start' }}>
        <div>
          <div className="card flat" style={{ padding: 0, overflow: 'hidden' }}>
            <div className="tile" style={{ border: 0, cursor: 'default' }}>
              <div className="ph" style={{ aspectRatio: '5/6' }}>
                <ItemImage item={it} />
              </div>
            </div>
          </div>
          <div className="row wrap" style={{ marginTop: 10 }}>
            <SourceBadge source={it.source === 'gemini' ? 'gemini' : 'local'} />
            {(it.imageId || it.originalImageId) && (
              <button className="btn sm ghost" disabled={loadingStudio} onClick={openStudio}>
                {loadingStudio ? <span className="spinner" /> : null} Edit photo
              </button>
            )}
            <button className="btn sm ghost" onClick={() => replacePhoto.current?.click()}>
              {it.imageId ? 'Replace photo' : 'Add photo'}
            </button>
            {(it.imageId || it.originalImageId) && geminiReady() && (
              <button className="btn sm ghost" disabled={aiBusy} onClick={enhance}>
                {aiBusy ? <span className="spinner" /> : '✦'} Gemini
              </button>
            )}
          </div>
          <div className="grid-2" style={{ marginTop: 14 }}>
            <div className="card flat">
              <div className="kpi">{u.wears}</div>
              <div className="kpi-label">Wears{u.lastWorn ? ` · last ${u.lastWorn}` : ''}</div>
            </div>
            <div className="card flat">
              <div className="kpi">{money(u.costPerWear)}</div>
              <div className="kpi-label">Cost per wear</div>
            </div>
            <div className="card flat">
              <div className="kpi">{index.perItem[it.id] ?? 0}</div>
              <div className="kpi-label">Outfits it creates</div>
            </div>
            <div
              className="card flat"
              style={{ cursor: 'pointer' }}
              onClick={() => go(`/creative/one-item?id=${it.id}`)}
            >
              <div className="kpi" style={{ fontSize: 20 }}>
                Style this →
              </div>
              <div className="kpi-label">One item, five looks</div>
            </div>
          </div>
        </div>
        <div className="stack" style={{ gap: 18 }}>
          <IdentityField item={it} onChange={setIt} />
          <DetailFields it={it} set={set} />
          <div className="row wrap">
            <button className="btn" onClick={save} disabled={!dirty}>
              Save changes
            </button>
            <button className="btn ghost" onClick={() => go(`/palette?item=${it.id}`)}>
              Best colour matches
            </button>
            <button
              className="btn danger"
              onClick={async () => {
                if (confirm(`Remove “${it.name}” from your wardrobe?`)) {
                  await removeItem(it.id);
                  toast('Removed');
                  go('/wardrobe');
                }
              }}
            >
              Delete
            </button>
          </div>
        </div>
      </div>
      {studio && (
        <PhotoStudio
          initial={studio}
          onCancel={() => setStudio(null)}
          onDone={async (st) => {
            setStudio(null);
            const ids = await saveStudio(st);
            const rec = reclassify(st);
            const next = { ...it, ...ids, features: rec.features };
            setIt(next);
            await saveItem(next);
            await imageURL(ids.imageId);
            toast('Photo updated');
          }}
        />
      )}
    </div>
  );
}
