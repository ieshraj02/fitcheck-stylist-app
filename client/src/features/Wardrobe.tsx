import { useMemo, useState } from 'react';
import { useStore, saveItem } from '../data/store';
import { useOutfitIndex } from '../data/engine';
import { usage } from '../core/engine/insights';
import { colorFamily, FAMILY_HEX } from '../core/color';
import {
  AESTHETIC_LABEL,
  CATEGORIES,
  CATEGORY_LABEL,
  SEASONS,
  type Aesthetic,
  type Category,
  type ClothingItem,
  type Season,
} from '../core/types';
import { Chips, Empty, Icon, ItemImage, PageHead, Seg, Sheet, Swatch, go, money } from '../ui/kit';

type Sort = 'recent' | 'most-worn' | 'least-worn' | 'rating' | 'versatile';

export function Wardrobe() {
  const items = useStore((s) => s.items);
  const wears = useStore((s) => s.wears);
  const { index } = useOutfitIndex();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<Category | 'all'>('all');
  const [favOnly, setFavOnly] = useState(false);
  const [families, setFamilies] = useState<string[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [styles, setStyles] = useState<Aesthetic[]>([]);
  const [sort, setSort] = useState<Sort>('recent');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);

  const use = useMemo(() => new Map(usage(items, wears).map((u) => [u.item.id, u])), [items, wears]);
  const presentFamilies = useMemo(
    () => [...new Set(items.map((i) => colorFamily(i.colors[0]?.hex ?? '#888')))],
    [items],
  );

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = items.filter(
      (i) =>
        (cat === 'all' || i.category === cat) &&
        (!favOnly || i.favorite) &&
        (!families.length || families.includes(colorFamily(i.colors[0]?.hex ?? '#888'))) &&
        (!seasons.length || seasons.some((s) => i.seasons.includes(s))) &&
        (!styles.length || styles.some((s) => i.styles.includes(s))) &&
        (!t ||
          `${i.name} ${i.brand ?? ''} ${i.subtype} ${i.material} ${i.styles.join(' ')} ${colorFamily(i.colors[0]?.hex ?? '#888')}`
            .toLowerCase()
            .includes(t)),
    );
    const wearsOf = (i: ClothingItem) => use.get(i.id)?.wears ?? 0;
    const cmp: Record<Sort, (a: ClothingItem, b: ClothingItem) => number> = {
      recent: (a, b) => b.createdAt - a.createdAt,
      'most-worn': (a, b) => wearsOf(b) - wearsOf(a),
      'least-worn': (a, b) => wearsOf(a) - wearsOf(b),
      rating: (a, b) => b.rating - a.rating,
      versatile: (a, b) => (index.perItem[b.id] ?? 0) - (index.perItem[a.id] ?? 0),
    };
    return list.sort(cmp[sort]);
  }, [items, q, cat, favOnly, families, seasons, styles, sort, use, index]);

  const activeFilters = families.length + seasons.length + styles.length + (favOnly ? 1 : 0);
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c, items.filter((i) => i.category === c).length]));

  return (
    <div className="page">
      <PageHead
        eyebrow={`${items.length} pieces`}
        title="Wardrobe"
        right={
          <button className="btn" onClick={() => go('/wardrobe/add')}>
            {Icon.plus}
            <span>Add</span>
          </button>
        }
      />
      <div className="row" style={{ marginTop: 18 }}>
        <div
          className="row"
          style={{
            flex: 1,
            background: 'var(--card)',
            border: '1px solid var(--grey)',
            borderRadius: 999,
            padding: '0 14px',
            gap: 8,
          }}
        >
          <span style={{ width: 18, color: 'var(--muted)' }}>{Icon.search}</span>
          <input
            className="input"
            style={{ border: 0, padding: '11px 0', background: 'transparent' }}
            placeholder="Search name, brand, colour, style…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search wardrobe"
          />
        </div>
        <button className="btn ghost sm" onClick={() => setFiltersOpen(true)}>
          Filters{activeFilters ? ` · ${activeFilters}` : ''}
        </button>
      </div>
      <div className="chips scroll" style={{ marginTop: 14 }}>
        <button className={`chip ${cat === 'all' ? 'on' : ''}`} onClick={() => setCat('all')}>
          All
        </button>
        {CATEGORIES.filter((c) => counts[c]).map((c) => (
          <button key={c} className={`chip ${cat === c ? 'on' : ''}`} onClick={() => setCat(c)}>
            {CATEGORY_LABEL[c]} <span style={{ opacity: 0.6 }}>{counts[c]}</span>
          </button>
        ))}
        <button className={`chip ${favOnly ? 'on' : ''}`} onClick={() => setFavOnly(!favOnly)}>
          ♥ Favourites
        </button>
      </div>
      <div className="row between" style={{ margin: '16px 0 12px' }}>
        <select
          className="input"
          style={{ width: 'auto', padding: '7px 12px', fontSize: 13 }}
          value={sort}
          onChange={(e) => setSort(e.target.value as Sort)}
          aria-label="Sort"
        >
          <option value="recent">Recently added</option>
          <option value="most-worn">Most worn</option>
          <option value="least-worn">Least worn</option>
          <option value="rating">Your rating</option>
          <option value="versatile">Most versatile</option>
        </select>
        <button className="link" onClick={() => setStatsOpen(true)}>
          Wardrobe statistics
        </button>
      </div>

      {!items.length ? (
        <Empty title="Your wardrobe is empty">
          Photograph a piece of clothing, or load the sample wardrobe from Home to explore.
        </Empty>
      ) : !shown.length ? (
        <Empty title="Nothing matches">Try clearing a filter.</Empty>
      ) : (
        <div className="wgrid">
          {shown.map((i) => (
            <div
              key={i.id}
              className="tile"
              onClick={() => go(`/item/${i.id}`)}
              role="link"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && go(`/item/${i.id}`)}
            >
              <div className="ph">
                <ItemImage item={i} />
              </div>
              <button
                className="fav"
                aria-label={i.favorite ? 'Unfavourite' : 'Favourite'}
                onClick={(e) => {
                  e.stopPropagation();
                  void saveItem({ ...i, favorite: !i.favorite });
                }}
                style={{ color: i.favorite ? 'var(--bad)' : 'var(--muted)' }}
              >
                <span style={{ width: 16, height: 16, display: 'flex' }}>
                  {i.favorite ? Icon.heartFill : Icon.heart}
                </span>
              </button>
              <div className="meta">
                <div className="name">{i.name}</div>
                <div className="sub">
                  {i.colors.slice(0, 3).map((c) => (
                    <Swatch key={c.hex} hex={c.hex} />
                  ))}
                  <span>{use.get(i.id)?.wears ?? 0} wears</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Sheet open={filtersOpen} onClose={() => setFiltersOpen(false)} title="Filters">
        <div className="stack" style={{ gap: 18 }}>
          <div>
            <div className="label" style={{ marginBottom: 8 }}>
              Colour
            </div>
            <div className="chips">
              {presentFamilies.map((f) => (
                <button
                  key={f}
                  className={`chip sm ${families.includes(f) ? 'on' : ''}`}
                  onClick={() =>
                    setFamilies(families.includes(f) ? families.filter((x) => x !== f) : [...families, f])
                  }
                >
                  <Swatch hex={FAMILY_HEX[f]} />
                  {f}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="label" style={{ marginBottom: 8 }}>
              Season
            </div>
            <Chips
              small
              multi
              options={SEASONS}
              value={seasons}
              onChange={(v) => setSeasons(v as Season[])}
            />
          </div>
          <div>
            <div className="label" style={{ marginBottom: 8 }}>
              Style
            </div>
            <Chips
              small
              multi
              options={Object.keys(AESTHETIC_LABEL) as Aesthetic[]}
              labels={AESTHETIC_LABEL}
              value={styles}
              onChange={(v) => setStyles(v as Aesthetic[])}
            />
          </div>
          <div className="row">
            <button
              className="btn ghost"
              onClick={() => {
                setFamilies([]);
                setSeasons([]);
                setStyles([]);
                setFavOnly(false);
              }}
            >
              Clear
            </button>
            <button className="btn" onClick={() => setFiltersOpen(false)}>
              Show {shown.length}
            </button>
          </div>
        </div>
      </Sheet>
      <Sheet open={statsOpen} onClose={() => setStatsOpen(false)} title="Wardrobe statistics">
        <Stats />
      </Sheet>
    </div>
  );
}

function Stats() {
  const items = useStore((s) => s.items);
  const wears = useStore((s) => s.wears);
  const u = usage(items, wears);
  const total = items.reduce((s, i) => s + (i.price ?? 0), 0);
  const worn30 = new Set(
    wears
      .filter((w) => w.date >= new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10))
      .flatMap((w) => w.itemIds),
  );
  const fams = new Map<string, number>();
  items.forEach((i) => {
    const f = colorFamily(i.colors[0]?.hex ?? '#888');
    fams.set(f, (fams.get(f) ?? 0) + 1);
  });
  const [mode, setMode] = useState<'overview' | 'colours'>('overview');
  return (
    <div className="stack">
      <Seg
        options={['overview', 'colours'] as const}
        value={mode}
        onChange={setMode}
        labels={{ overview: 'Overview', colours: 'Colours' }}
      />
      {mode === 'overview' ? (
        <div className="grid-2" style={{ marginTop: 6 }}>
          <div className="card flat">
            <div className="kpi">{items.length}</div>
            <div className="kpi-label">Pieces</div>
          </div>
          <div className="card flat">
            <div className="kpi">{money(total)}</div>
            <div className="kpi-label">Recorded value</div>
          </div>
          <div className="card flat">
            <div className="kpi">{Math.round((worn30.size / Math.max(1, items.length)) * 100)}%</div>
            <div className="kpi-label">Worn in the last 30 days</div>
          </div>
          <div className="card flat">
            <div className="kpi">{items.filter((i) => i.favorite).length}</div>
            <div className="kpi-label">Favourites</div>
          </div>
          <div className="card flat">
            <div className="kpi">{u.filter((r) => r.wears === 0).length}</div>
            <div className="kpi-label">Never worn</div>
          </div>
          <div className="card flat">
            <div className="kpi">{wears.length}</div>
            <div className="kpi-label">Outfits logged</div>
          </div>
        </div>
      ) : (
        <div className="stack" style={{ marginTop: 6 }}>
          {[...fams.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([f, n]) => (
              <div key={f} className="row">
                <Swatch hex={FAMILY_HEX[f]} lg />
                <div style={{ flex: 1 }}>
                  <div className="row between small">
                    <span style={{ textTransform: 'capitalize' }}>{f}</span>
                    <span>{n}</span>
                  </div>
                  <div className="bar">
                    <i style={{ width: `${(n / items.length) * 100}%`, background: FAMILY_HEX[f] }} />
                  </div>
                </div>
              </div>
            ))}
        </div>
      )}
      <button className="btn ghost" onClick={() => go('/insights')}>
        Open Wardrobe Intelligence
      </button>
    </div>
  );
}
