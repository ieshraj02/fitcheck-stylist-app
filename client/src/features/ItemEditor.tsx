import { useEffect, useRef, useState } from 'react';
import { useStore, saveItem, removeItem, uid } from '../data/store';
import { useOutfitIndex } from '../data/engine';
import { processPhoto, getImage } from '../data/images';
import { usage } from '../core/engine/insights';
import { subtypesFor, MATERIALS, subtypeOf } from '../core/catalog';
import { defaultsForSubtype } from '../core/recognize';
import { colorName } from '../core/color';
import { AESTHETIC_LABEL, CATEGORIES, CATEGORY_LABEL, SEASONS, type Aesthetic, type Category, type ClothingItem, type Fit, type Pattern, type Season } from '../core/types';
import { Chips, Icon, ItemImage, SourceBadge, Toggle, go, money, toast } from '../ui/kit';
import { geminiReady, UNAVAILABLE_TEXT } from '../ai/gemini';
import { mergeGemini, recognizeWithGemini } from '../ai/tasks';
import type { Recognition } from '../core/recognize';

const blank = (): ClothingItem => ({
  id: uid(), updatedAt: Date.now(), createdAt: Date.now(), name: '', category: 'top', subtype: 'tshirt', colors: [{ hex: '#8E8E8E', share: 1 }],
  pattern: 'solid', material: 'cotton', styles: [], fit: 'regular', seasons: ['spring', 'summer', 'autumn', 'winter'], rating: 3, favorite: false, source: 'manual',
});

export function AddItems() {
  const [queue, setQueue] = useState<File[]>([]);
  const [current, setCurrent] = useState<{ item: ClothingItem; rec?: Recognition; file?: File } | null>(null);
  const [busy, setBusy] = useState(false);
  const [removeBg, setRemoveBg] = useState(true);
  const camRef = useRef<HTMLInputElement>(null);
  const galRef = useRef<HTMLInputElement>(null);

  const processNext = async (files: File[]) => {
    const [f, ...rest] = files;
    setQueue(rest);
    if (!f) { setCurrent(null); return; }
    setBusy(true);
    try {
      const p = await processPhoto(f, f.name, removeBg);
      const r = p.recognition;
      setCurrent({
        file: f, rec: r,
        item: { ...blank(), name: r.name, category: r.category, subtype: r.subtype, colors: r.colors, pattern: r.pattern, material: r.material, styles: r.styles, fit: r.fit, seasons: r.seasons, imageId: p.cleanId, originalImageId: p.originalId, source: 'local', confidence: r.confidence },
      });
    } catch {
      toast('Couldn’t read that image — try another photo');
      void processNext(rest);
    } finally { setBusy(false); }
  };

  const onFiles = (fl: FileList | null) => { if (fl?.length) void processNext([...fl]); };

  if (current) {
    return <ItemForm initial={current.item} rec={current.rec} photo={current.file} isNew remaining={queue.length}
      onDone={() => (queue.length ? processNext(queue) : go('/wardrobe'))} />;
  }

  return (
    <div className="page">
      <button className="link" onClick={() => history.back()}>← Back</button>
      <h1 style={{ marginTop: 10 }}>Add to wardrobe</h1>
      <p className="lede">Lay the piece flat or hang it against a plain wall in good light. FITMIND removes the background, reads its colours and identifies it — all on this device.</p>
      <div className="grid" style={{ marginTop: 24, maxWidth: 480 }}>
        <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => onFiles(e.target.files)} />
        <input ref={galRef} type="file" accept="image/*" multiple hidden onChange={(e) => onFiles(e.target.files)} />
        <button className="btn" disabled={busy} onClick={() => camRef.current?.click()}>{busy ? <span className="spinner" /> : Icon.camera} Take a photo</button>
        <button className="btn ghost" disabled={busy} onClick={() => galRef.current?.click()}>Choose from gallery (multiple allowed)</button>
        <button className="btn ghost" disabled={busy} onClick={() => setCurrent({ item: blank() })}>Add without a photo</button>
        <div className="setting"><div><div>Clean product-style image</div><div className="tiny muted">Removes plain backgrounds. Turn off for busy backgrounds.</div></div><Toggle label="Remove background" on={removeBg} onChange={setRemoveBg} /></div>
      </div>
      {busy && <p className="muted small" style={{ marginTop: 18 }}>Analysing on-device…</p>}
    </div>
  );
}

export function EditItem({ id }: { id: string }) {
  const item = useStore((s) => s.items.find((i) => i.id === id));
  if (!item) return <div className="page"><p>Item not found.</p><button className="btn" onClick={() => go('/wardrobe')}>Back to wardrobe</button></div>;
  return <ItemForm key={item.id} initial={item} onDone={() => go('/wardrobe')} />;
}

function ItemForm({ initial, rec, photo, isNew, remaining = 0, onDone }: { initial: ClothingItem; rec?: Recognition; photo?: Blob; isNew?: boolean; remaining?: number; onDone: () => void }) {
  const [it, setIt] = useState<ClothingItem>(initial);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiNote, setAiNote] = useState<string>();
  const wears = useStore((s) => s.wears);
  const { index } = useOutfitIndex();
  const u = usage([it], wears)[0];
  const set = <K extends keyof ClothingItem>(k: K, v: ClothingItem[K]) => setIt((x) => ({ ...x, [k]: v }));
  useEffect(() => setIt(initial), [initial]);

  const changeSubtype = (key: string) => {
    const d = defaultsForSubtype(key, it.category);
    setIt((x) => ({ ...x, subtype: key, styles: x.styles.length ? x.styles : d.styles }));
  };
  const changeCategory = (c: Category) => {
    const s = subtypesFor(c)[0];
    setIt((x) => ({ ...x, category: c, subtype: s.key, styles: s.styles.slice(0, 4), seasons: s.seasons }));
  };

  const enhance = async () => {
    setAiBusy(true); setAiNote(undefined);
    const src = photo ?? (it.originalImageId ? (await getImage(it.originalImageId))?.blob : it.imageId ? (await getImage(it.imageId))?.blob : undefined);
    if (!src) { setAiBusy(false); setAiNote('No photo to analyse.'); return; }
    const r = await recognizeWithGemini(src);
    setAiBusy(false);
    if (!('value' in r)) { setAiNote(`${r.message} Keeping the on-device result.`); return; }
    const localRec: Recognition = rec ?? { ...it, confidence: { category: 1, pattern: 1, material: 1, fit: 1 }, segmentationConfidence: 1, mask: new Uint8Array() } as unknown as Recognition;
    setIt((x) => ({ ...x, ...mergeGemini({ ...localRec, colors: x.colors }, r.value) }));
    setAiNote(r.note ?? 'Updated with Gemini. Review and save.');
  };

  const save = async () => {
    const name = it.name.trim() || `${colorName(it.colors[0]?.hex ?? '#888')} ${subtypeOf(it.subtype, it.category).label.toLowerCase()}`;
    await saveItem({ ...it, name });
    toast(isNew ? 'Added to wardrobe' : 'Saved');
    onDone();
  };

  const conf = it.confidence;
  const low = conf && Object.entries(conf).filter(([, v]) => (v ?? 1) < 0.5).map(([k]) => k);

  return (
    <div className="page">
      <button className="link" onClick={() => history.back()}>← Back</button>
      <div className="grid-2" style={{ marginTop: 12, alignItems: 'start' }}>
        <div>
          <div className="card flat" style={{ padding: 0, overflow: 'hidden' }}>
            <div className="tile" style={{ border: 0, cursor: 'default' }}><div className="ph" style={{ aspectRatio: '5/6' }}><ItemImage item={it} /></div></div>
          </div>
          <div className="row between" style={{ marginTop: 10 }}>
            <SourceBadge source={it.source === 'gemini' ? 'gemini' : 'local'} />
            {(it.imageId || photo) && geminiReady() && <button className="btn sm ghost" disabled={aiBusy} onClick={enhance}>{aiBusy ? <span className="spinner" /> : '✦'} Enhance with Gemini</button>}
          </div>
          {aiNote && <div className="notice gemini small" style={{ marginTop: 10 }}>{aiNote}</div>}
          {!geminiReady() && isNew && <div className="tiny muted" style={{ marginTop: 8 }}>Recognised on-device. Optional Gemini analysis can be enabled in Settings → AI & Intelligence.</div>}
          {low && low.length > 0 && <div className="notice warn small" style={{ marginTop: 10 }}>Please check: {low.join(', ')} — I’m not confident about {low.length > 1 ? 'these' : 'this'}.</div>}
          {!isNew && (
            <div className="grid-2" style={{ marginTop: 14 }}>
              <div className="card flat"><div className="kpi">{u.wears}</div><div className="kpi-label">Wears{u.lastWorn ? ` · last ${u.lastWorn}` : ''}</div></div>
              <div className="card flat"><div className="kpi">{money(u.costPerWear)}</div><div className="kpi-label">Cost per wear</div></div>
              <div className="card flat"><div className="kpi">{index.perItem[it.id] ?? 0}</div><div className="kpi-label">Outfits it creates</div></div>
              <div className="card flat" style={{ cursor: 'pointer' }} onClick={() => go(`/creative/one-item?id=${it.id}`)}><div className="kpi" style={{ fontSize: 20 }}>Style this →</div><div className="kpi-label">One item, five looks</div></div>
            </div>
          )}
        </div>

        <div className="stack" style={{ gap: 16 }}>
          {isNew && <div className="eyebrow">Review {remaining ? `· ${remaining} more after this` : ''}</div>}
          <div className="field"><label htmlFor="nm">Name</label><input id="nm" className="input" value={it.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Navy merino crewneck" /></div>
          <div className="field"><label>Category</label><Chips small options={CATEGORIES} labels={CATEGORY_LABEL} value={it.category} onChange={(v) => changeCategory(v as Category)} /></div>
          <div className="form-grid">
            <div className="field"><label htmlFor="ty">Type</label><select id="ty" className="input" value={it.subtype} onChange={(e) => changeSubtype(e.target.value)}>{subtypesFor(it.category).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></div>
            <div className="field"><label htmlFor="mt">Material</label><select id="mt" className="input" value={it.material} onChange={(e) => set('material', e.target.value)}>{[...new Set([...MATERIALS, it.material])].map((m) => <option key={m}>{m}</option>)}</select></div>
            <div className="field"><label htmlFor="pt">Pattern</label><select id="pt" className="input" value={it.pattern} onChange={(e) => set('pattern', e.target.value as Pattern)}>{['solid', 'striped', 'checked', 'printed', 'textured'].map((p) => <option key={p}>{p}</option>)}</select></div>
            <div className="field"><label htmlFor="ft">Fit</label><select id="ft" className="input" value={it.fit} onChange={(e) => set('fit', e.target.value as Fit)}>{['slim', 'regular', 'relaxed', 'oversized'].map((p) => <option key={p}>{p}</option>)}</select></div>
          </div>
          <div className="field">
            <label>Colours</label>
            <div className="row wrap">
              {it.colors.map((c, i) => (
                <label key={i} className="row" style={{ gap: 6, border: '1px solid var(--line)', borderRadius: 999, padding: '4px 10px 4px 4px', background: 'var(--card)' }}>
                  <input type="color" value={c.hex.toLowerCase()} onChange={(e) => set('colors', it.colors.map((x, j) => (j === i ? { ...x, hex: e.target.value.toUpperCase() } : x)))} style={{ width: 28, height: 28, border: 0, padding: 0, background: 'none', borderRadius: '50%' }} aria-label={`Colour ${i + 1}`} />
                  <span className="small">{colorName(c.hex)} <span className="muted">{i === 0 ? 'primary' : `${Math.round(c.share * 100)}%`}</span></span>
                  {it.colors.length > 1 && <button className="link" onClick={(e) => { e.preventDefault(); set('colors', it.colors.filter((_, j) => j !== i)); }} aria-label="Remove colour">×</button>}
                </label>
              ))}
              {it.colors.length < 4 && <button className="chip sm" onClick={() => set('colors', [...it.colors, { hex: '#FAFAFA', share: 0.2 }])}>+ colour</button>}
            </div>
          </div>
          <div className="field"><label>Season</label><Chips small multi options={SEASONS} value={it.seasons} onChange={(v) => set('seasons', v as Season[])} /></div>
          <div className="field"><label>Style</label><Chips small multi options={Object.keys(AESTHETIC_LABEL) as Aesthetic[]} labels={AESTHETIC_LABEL} value={it.styles} onChange={(v) => set('styles', v as Aesthetic[])} /></div>
          <div className="form-grid">
            <div className="field"><label htmlFor="br">Brand (optional)</label><input id="br" className="input" value={it.brand ?? ''} onChange={(e) => set('brand', e.target.value || undefined)} /></div>
            <div className="field"><label htmlFor="pr">Price (optional)</label><input id="pr" className="input" type="number" min="0" inputMode="decimal" value={it.price ?? ''} onChange={(e) => set('price', e.target.value === '' ? undefined : Number(e.target.value))} /></div>
          </div>
          <div className="row between">
            <div className="field"><label>Your rating</label>
              <div className="row" style={{ gap: 2 }} role="radiogroup" aria-label="Rating">{[1, 2, 3, 4, 5].map((n) => <button key={n} role="radio" aria-checked={it.rating === n} onClick={() => set('rating', n)} style={{ background: 'none', border: 0, fontSize: 24, cursor: 'pointer', color: n <= it.rating ? 'var(--ink)' : 'var(--grey)', padding: 2 }}>★</button>)}</div>
            </div>
            <div className="row"><span className="small">Favourite</span><Toggle label="Favourite" on={it.favorite} onChange={(v) => set('favorite', v)} /></div>
          </div>
          <div className="field"><label htmlFor="nt">Notes</label><textarea id="nt" className="input" value={it.notes ?? ''} onChange={(e) => set('notes', e.target.value || undefined)} placeholder="Tailoring, care, where it works best…" /></div>
          <div className="row wrap">
            <button className="btn" onClick={save}>{isNew ? (remaining ? 'Save & next' : 'Add to wardrobe') : 'Save changes'}</button>
            {isNew && remaining > 0 && <button className="btn ghost" onClick={onDone}>Skip</button>}
            {!isNew && <button className="btn ghost" onClick={() => go(`/palette?item=${it.id}`)}>Best colour matches</button>}
            {!isNew && <button className="btn danger" onClick={async () => { if (confirm(`Remove “${it.name}” from your wardrobe?`)) { await removeItem(it.id); toast('Removed'); go('/wardrobe'); } }}>Delete</button>}
          </div>
          {!geminiReady() && <span className="sr-only">{UNAVAILABLE_TEXT['not-configured']}</span>}
        </div>
      </div>
    </div>
  );
}
