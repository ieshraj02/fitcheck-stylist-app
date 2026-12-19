import { useMemo, useState } from 'react';
import {
  useStore,
  saveCalendar,
  removeCalendar,
  logWear,
  saveTrip,
  removeTrip,
  removeOutfit,
  uid,
} from '../data/store';
import { useGenContext, useSeason } from '../data/engine';
import { generateMany, outfitKey, scoreOutfit } from '../core/engine/generate';
import { planPacking } from '../core/engine/insights';
import { OCCASION_LABEL, type CalendarEntry, type Occasion, type Outfit, type Trip } from '../core/types';
import { OutfitBoard, OutfitCard } from '../ui/Outfit';
import { Chips, Empty, Icon, ItemImage, PageHead, Seg, Sheet, addDays, go, today, toast } from '../ui/kit';
import { cachedTomorrow } from '../data/weather';

function monday(iso: string) {
  const d = new Date(iso + 'T12:00');
  const k = (d.getDay() + 6) % 7;
  return addDays(iso, -k);
}

export function CalendarPage() {
  const calendar = useStore((s) => s.calendar);
  const wears = useStore((s) => s.wears);
  const items = useStore((s) => s.items);
  const saved = useStore((s) => s.outfits);
  const profile = useStore((s) => s.profile);
  const season = useSeason();
  const ctx = useGenContext();
  const [start, setStart] = useState(monday(today()));
  const [pick, setPick] = useState<string | null>(null);
  const [event, setEvent] = useState<{ date: string; title: string; occasion: Occasion } | null>(null);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const byId = new Map(items.map((i) => [i.id, i]));
  const tomorrow = addDays(today(), 1);
  const tomorrowEntry = calendar.find((c) => c.date === tomorrow && c.outfit);
  const tomorrowEvent = calendar.find((c) => c.date === tomorrow && c.occasion);
  const tomorrowOcc: Occasion = tomorrowEvent?.occasion ?? profile.lifestyle?.[0] ?? 'everyday';

  // Repeat detection: same outfit within 10 days of another wearing/plan
  const keyed = useMemo(() => {
    const all: { date: string; key: string }[] = [];
    calendar.forEach((c) => c.outfit && all.push({ date: c.date, key: outfitKey(c.outfit) }));
    return all;
  }, [calendar]);
  const isRepeat = (c: CalendarEntry) =>
    c.outfit &&
    keyed.some(
      (k) =>
        k.key === outfitKey(c.outfit!) &&
        k.date !== c.date &&
        Math.abs(Date.parse(k.date) - Date.parse(c.date)) <= 10 * 86400000,
    );

  const suggestFor = (date: string, occasion: Occasion, seed = 1) => {
    const weather = date === tomorrow ? cachedTomorrow() : undefined;
    return generateMany(
      {
        occasion,
        moods: profile.desiredLook ?? [],
        weather,
        season,
        seed: seed + date.length + Number(date.slice(-2)),
      },
      ctx,
      1,
      ['safe', 'elevated'],
    )[0];
  };
  const [tSeed, setTSeed] = useState(1);
  const tomorrowLook = useMemo(
    () => (tomorrowEntry ? null : suggestFor(tomorrow, tomorrowOcc, tSeed)),
    [ctx, tomorrowEntry, tomorrowOcc, tSeed],
  ); // eslint-disable-line react-hooks/exhaustive-deps

  const plan = async (date: string, outfit: Outfit, occasion?: Occasion) => {
    const existing = calendar.find((c) => c.date === date && !c.outfit && c.title);
    await saveCalendar({
      ...(existing ?? { id: uid(), worn: false }),
      updatedAt: Date.now(),
      date,
      outfit,
      occasion: occasion ?? existing?.occasion,
    } as CalendarEntry);
  };
  const markWorn = async (c: CalendarEntry) => {
    if (!c.outfit) return;
    await logWear(Object.values(c.outfit.items).filter(Boolean) as string[], c.date);
    await saveCalendar({ ...c, worn: true });
    toast('Marked as worn');
  };

  return (
    <div className="page">
      <PageHead
        eyebrow="Outfit calendar"
        title="Your week"
        right={
          <button className="btn ghost" onClick={() => go('/calendar/packing')}>
            Packing planner
          </button>
        }
      />

      {items.length > 0 && (
        <div className="card section" style={{ marginTop: 22 }}>
          <div className="row between">
            <div>
              <div className="eyebrow">Tomorrow</div>
              <h3 style={{ marginTop: 4 }}>
                {tomorrowEvent?.title ?? OCCASION_LABEL[tomorrowOcc]}
                {cachedTomorrow() ? ` · ${Math.round(cachedTomorrow()!.tempC)}°C` : ''}
              </h3>
            </div>
            {!tomorrowEntry && (
              <button
                className="icon-btn"
                aria-label="Another suggestion"
                onClick={() => setTSeed(tSeed + 1)}
              >
                {Icon.refresh}
              </button>
            )}
          </div>
          {tomorrowEntry?.outfit ? (
            <div style={{ marginTop: 12 }}>
              <OutfitBoard outfit={tomorrowEntry.outfit} />
              <p className="small muted">Planned. Have a good day tomorrow.</p>
            </div>
          ) : tomorrowLook ? (
            <div style={{ marginTop: 12 }} className="grid-2">
              <OutfitBoard outfit={tomorrowLook} />
              <div className="stack">
                <ul className="reasons">
                  {tomorrowLook.reasons.slice(0, 3).map((r, i) => (
                    <li key={i}>{r.text}</li>
                  ))}
                </ul>
                <button
                  className="btn"
                  onClick={async () => {
                    await plan(
                      tomorrow,
                      { items: tomorrowLook.items, direction: tomorrowLook.direction },
                      tomorrowOcc,
                    );
                    toast('Planned for tomorrow');
                  }}
                >
                  Plan this for tomorrow
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}

      <div className="row between section">
        <button className="icon-btn" aria-label="Previous week" onClick={() => setStart(addDays(start, -7))}>
          {Icon.back}
        </button>
        <strong style={{ fontWeight: 500 }}>
          {new Date(start + 'T12:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} –{' '}
          {new Date(addDays(start, 6) + 'T12:00').toLocaleDateString(undefined, {
            day: 'numeric',
            month: 'short',
          })}
        </strong>
        <button
          className="icon-btn"
          aria-label="Next week"
          onClick={() => setStart(addDays(start, 7))}
          style={{ transform: 'scaleX(-1)' }}
        >
          {Icon.back}
        </button>
      </div>
      <div className="week" style={{ marginTop: 14 }}>
        {days.map((d) => {
          const entries = calendar.filter((c) => c.date === d);
          const worn = wears.filter((w) => w.date === d);
          const past = d < today();
          return (
            <div key={d} className={`day ${d === today() ? 'today' : ''}`}>
              <div>
                <div className="dname">
                  {new Date(d + 'T12:00').toLocaleDateString(undefined, { weekday: 'short' })}
                </div>
                <div className="dnum">{Number(d.slice(-2))}</div>
              </div>
              {entries.map((c) => (
                <div key={c.id} className="stack" style={{ gap: 6 }}>
                  {c.title && (
                    <div className="tiny" style={{ fontWeight: 600 }}>
                      {c.title}
                    </div>
                  )}
                  {c.occasion && (
                    <span className="pill" style={{ alignSelf: 'flex-start' }}>
                      {OCCASION_LABEL[c.occasion]}
                    </span>
                  )}
                  {c.outfit && <OutfitBoard outfit={c.outfit} compact />}
                  {isRepeat(c) && (
                    <span className="tiny" style={{ color: 'var(--warn)' }}>
                      Repeats within 10 days
                    </span>
                  )}
                  <div className="row" style={{ gap: 4 }}>
                    {c.outfit && !c.worn && (
                      <button
                        className="btn sm ghost"
                        style={{ padding: '4px 8px', fontSize: 11 }}
                        onClick={() => markWorn(c)}
                      >
                        Wore it
                      </button>
                    )}
                    {c.worn && (
                      <span className="tiny" style={{ color: 'var(--ok)' }}>
                        ✓ worn
                      </span>
                    )}
                    <button className="link tiny" onClick={() => removeCalendar(c.id)}>
                      remove
                    </button>
                  </div>
                </div>
              ))}
              {worn
                .filter(() => !entries.some((e) => e.worn))
                .map((w) => (
                  <div key={w.id} className="row wrap" style={{ gap: 3 }} title="Logged wear">
                    {w.itemIds.slice(0, 4).map((id) => (
                      <div key={id} className="thumb sm" style={{ width: 30, height: 36 }}>
                        <ItemImage item={byId.get(id)} />
                      </div>
                    ))}
                  </div>
                ))}
              {!past && (
                <div className="stack" style={{ gap: 4, marginTop: 'auto' }}>
                  {!entries.some((e) => e.outfit) && (
                    <button
                      className="btn sm"
                      style={{ fontSize: 12, padding: '6px 10px' }}
                      onClick={async () => {
                        const occ = entries.find((e) => e.occasion)?.occasion ?? 'everyday';
                        const l = suggestFor(d, occ);
                        if (l) {
                          await plan(d, { items: l.items, direction: l.direction }, occ);
                          toast('Suggested outfit planned');
                        }
                      }}
                    >
                      Suggest
                    </button>
                  )}
                  <button
                    className="btn sm ghost"
                    style={{ fontSize: 12, padding: '6px 10px' }}
                    onClick={() => setPick(d)}
                  >
                    Choose saved
                  </button>
                  <button
                    className="link tiny"
                    onClick={() => setEvent({ date: d, title: '', occasion: 'work' })}
                  >
                    + event
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <section className="section">
        <div className="section-head">
          <h3>Saved outfits</h3>
          <button className="link" onClick={() => go('/outfits')}>
            All
          </button>
        </div>
        {saved.length ? (
          <div className="scroller">
            {saved
              .slice(-8)
              .reverse()
              .map((o) => (
                <div key={o.id} style={{ width: 200 }}>
                  <OutfitBoard outfit={o} compact />
                  <div className="tiny" style={{ marginTop: 4 }}>
                    {o.name}
                  </div>
                </div>
              ))}
          </div>
        ) : (
          <p className="small muted">Save outfits from Style AI to reuse them here.</p>
        )}
      </section>

      <Sheet open={!!pick} onClose={() => setPick(null)} title="Choose a saved outfit">
        {saved.length ? (
          <div className="grid-2">
            {saved.map((o) => (
              <button
                key={o.id}
                className="card flat"
                style={{ textAlign: 'left', cursor: 'pointer', padding: 10 }}
                onClick={async () => {
                  await plan(pick!, { items: o.items, direction: o.direction }, o.occasion);
                  setPick(null);
                  toast('Planned');
                }}
              >
                <OutfitBoard outfit={o} compact />
                <div className="tiny" style={{ marginTop: 6 }}>
                  {o.name}
                </div>
              </button>
            ))}
          </div>
        ) : (
          <p className="muted">No saved outfits yet.</p>
        )}
      </Sheet>
      <Sheet open={!!event} onClose={() => setEvent(null)} title="Add an event">
        {event && (
          <div className="stack">
            <input
              className="input"
              placeholder="e.g. Anna’s wedding"
              value={event.title}
              onChange={(e) => setEvent({ ...event, title: e.target.value })}
            />
            <Chips
              small
              options={Object.keys(OCCASION_LABEL) as Occasion[]}
              labels={OCCASION_LABEL}
              value={event.occasion}
              onChange={(v) => setEvent({ ...event, occasion: v as Occasion })}
            />
            <button
              className="btn"
              onClick={async () => {
                await saveCalendar({
                  id: uid(),
                  updatedAt: Date.now(),
                  date: event.date,
                  title: event.title || OCCASION_LABEL[event.occasion],
                  occasion: event.occasion,
                  worn: false,
                });
                setEvent(null);
                toast('Event added — tap Suggest for an outfit');
              }}
            >
              Add event
            </button>
          </div>
        )}
      </Sheet>
    </div>
  );
}

export function Packing() {
  const trips = useStore((s) => s.trips);
  const items = useStore((s) => s.items);
  const wears = useStore((s) => s.wears);
  const profile = useStore((s) => s.profile);
  const [draft, setDraft] = useState<Omit<Trip, 'id' | 'updatedAt'>>({
    name: '',
    start: addDays(today(), 7),
    end: addDays(today(), 10),
    occasions: ['casual', 'date'],
    climate: 'mild',
    packed: [],
  });
  const [openId, setOpenId] = useState<string | null>(trips[0]?.id ?? null);
  const trip = trips.find((t) => t.id === openId);
  const dates = (t: { start: string; end: string }) => {
    const out: string[] = [];
    for (let d = t.start; d <= t.end && out.length < 21; d = addDays(d, 1)) out.push(d);
    return out;
  };
  const plan = useMemo(
    () => (trip ? planPacking(items, wears, dates(trip), trip.occasions, trip.climate, profile) : null),
    [trip, items, wears, profile],
  );
  const byId = new Map(items.map((i) => [i.id, i]));

  return (
    <div className="page">
      <button className="link" onClick={() => go('/calendar')}>
        ← Calendar
      </button>
      <h1 style={{ marginTop: 12 }}>Packing planner</h1>
      <p className="lede">A mix-and-match suitcase: the fewest pieces that cover every day of the trip.</p>
      <div className="grid-2 section" style={{ alignItems: 'start' }}>
        <div className="card flat stack">
          <h3>New trip</h3>
          <input
            className="input"
            placeholder="Trip name (e.g. Lisbon)"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
          <div className="form-grid">
            <div className="field">
              <label>From</label>
              <input
                className="input"
                type="date"
                value={draft.start}
                onChange={(e) => setDraft({ ...draft, start: e.target.value })}
              />
            </div>
            <div className="field">
              <label>To</label>
              <input
                className="input"
                type="date"
                value={draft.end}
                min={draft.start}
                onChange={(e) => setDraft({ ...draft, end: e.target.value })}
              />
            </div>
          </div>
          <div className="field">
            <label>Climate</label>
            <Seg
              options={['cold', 'mild', 'warm', 'hot'] as const}
              value={draft.climate}
              onChange={(v) => setDraft({ ...draft, climate: v })}
            />
          </div>
          <div className="field">
            <label>Occasions</label>
            <Chips
              small
              multi
              options={
                ['casual', 'date', 'work', 'party', 'formal', 'wedding', 'gym', 'holiday'] as Occasion[]
              }
              labels={OCCASION_LABEL}
              value={draft.occasions}
              onChange={(v) => setDraft({ ...draft, occasions: v as Occasion[] })}
            />
          </div>
          <button
            className="btn"
            disabled={!items.length || draft.end < draft.start}
            onClick={async () => {
              const t = await saveTrip({
                ...draft,
                id: uid(),
                updatedAt: Date.now(),
                name: draft.name || 'Trip',
              });
              setOpenId(t.id);
            }}
          >
            Plan packing
          </button>
          {trips.length > 0 && (
            <>
              <div className="label" style={{ marginTop: 8 }}>
                Your trips
              </div>
              {trips.map((t) => (
                <button
                  key={t.id}
                  className={`btn sm ${t.id === openId ? '' : 'ghost'}`}
                  onClick={() => setOpenId(t.id)}
                >
                  {t.name} · {t.start}
                </button>
              ))}
            </>
          )}
        </div>
        {trip && plan ? (
          <div className="stack">
            <div className="card dark row between">
              <div>
                <div className="kpi" style={{ color: '#fbf7ef' }}>
                  {plan.itemIds.length}
                </div>
                <div className="muted small">pieces for {plan.days.length} days</div>
              </div>
              <button
                className="btn light sm"
                onClick={async () => {
                  await removeTrip(trip.id);
                  setOpenId(null);
                }}
              >
                Delete trip
              </button>
            </div>
            <div className="card flat">
              <h3>Checklist</h3>
              {plan.itemIds.map((id) => {
                const it = byId.get(id);
                if (!it) return null;
                const packed = trip.packed.includes(id);
                return (
                  <label key={id} className="list-row" style={{ cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={packed}
                      onChange={() =>
                        saveTrip({
                          ...trip,
                          packed: packed ? trip.packed.filter((x) => x !== id) : [...trip.packed, id],
                        })
                      }
                    />
                    <div className="thumb sm">
                      <ItemImage item={it} />
                    </div>
                    <span
                      className="small"
                      style={{
                        textDecoration: packed ? 'line-through' : undefined,
                        color: packed ? 'var(--muted)' : undefined,
                      }}
                    >
                      {it.name}
                    </span>
                  </label>
                );
              })}
            </div>
            <h3>Day by day</h3>
            {plan.days.map((d) => (
              <div key={d.date} className="card flat">
                <div className="row between small" style={{ marginBottom: 8 }}>
                  <strong style={{ fontWeight: 500 }}>
                    {new Date(d.date + 'T12:00').toLocaleDateString(undefined, {
                      weekday: 'long',
                      day: 'numeric',
                      month: 'short',
                    })}
                  </strong>
                  <span className="pill">{OCCASION_LABEL[d.occasion]}</span>
                </div>
                <OutfitBoard outfit={{ items: d.items }} compact />
              </div>
            ))}
          </div>
        ) : (
          <Empty title="No trip selected">Create a trip to get a packing list.</Empty>
        )}
      </div>
    </div>
  );
}

export function SavedOutfits() {
  const saved = useStore((s) => s.outfits);
  const season = useSeason();
  const [open, setOpen] = useState<string | null>(null);
  const o = saved.find((x) => x.id === open);
  return (
    <div className="page">
      <PageHead eyebrow={`${saved.length} saved`} title="Saved outfits" />
      {!saved.length ? (
        <Empty title="Nothing saved yet">Generate looks in Style AI and tap Save.</Empty>
      ) : (
        <div className="grid-3 section">
          {[...saved].reverse().map((s) => (
            <div
              key={s.id}
              className="card flat"
              style={{ cursor: 'pointer', padding: 12 }}
              onClick={() => setOpen(s.id)}
            >
              <OutfitBoard outfit={s} compact />
              <div className="row between" style={{ marginTop: 8 }}>
                <span className="small" style={{ fontWeight: 500 }}>
                  {s.name}
                </span>
                <span className="tiny muted">{s.source === 'gemini' ? '✦ Gemini' : ''}</span>
              </div>
            </div>
          ))}
        </div>
      )}
      <Sheet open={!!o} onClose={() => setOpen(null)} title={o?.name}>
        {o && <SavedDetail id={o.id} season={season} onClose={() => setOpen(null)} />}
      </Sheet>
    </div>
  );
}

function SavedDetail({
  id,
  season,
  onClose,
}: {
  id: string;
  season: ReturnType<typeof useSeason>;
  onClose: () => void;
}) {
  const o = useStore((s) => s.outfits.find((x) => x.id === id))!;
  const ctx = useGenContext();
  const weather = useStore((s) => s.weather);
  const req = { occasion: o.occasion ?? ('everyday' as Occasion), moods: [], weather, season };
  const e = useMemo(() => scoreOutfit(o, req, ctx), [o, ctx]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="stack">
      <OutfitCard
        look={{
          items: o.items,
          direction: o.direction ?? 'safe',
          score: e.score,
          reasons: e.reasons,
          key: outfitKey(o),
        }}
        req={req}
        source={o.source === 'gemini' ? 'gemini' : 'local'}
      />
      <button
        className="btn danger"
        onClick={async () => {
          await removeOutfit(o.id);
          onClose();
          toast('Removed');
        }}
      >
        Delete outfit
      </button>
    </div>
  );
}
