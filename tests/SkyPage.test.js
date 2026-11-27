import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import SkyPage from '../src/components/SkyPage.vue'
import { useSkyView } from '../src/composables/useSkyView'
import { nightRange, stepTime } from '../src/engine/sky'
import { toLocalIso } from '../src/engine/time'
import { fmtTime } from '../src/format'
import skyData from '../src/engine/sky.json'

const location = { name: 'Big Bend National Park, TX', latitude: 29.33, longitude: -103.21, elevationM: 1111,
                   timezone: 'America/Chicago' }
// 00:00 CDT on 2026-10-06 at Big Bend: M45 is 28° up in the ENE, Saturn 54° and SS Cyg 68° up, M42 below the horizon.
const NIGHT = new Date('2026-10-06T05:00:00Z')
const target = (id, name, targetClass, score) => ({
  id, name, targetClass, score, maxAlt: 60, bestTime: '2026-10-06T01:00:00-05:00', altAtBest: 60, azAtBest: 90,
  window: { start: '2026-10-05T20:52:00-05:00', end: '2026-10-06T06:10:00-05:00' }, moonInterference: 0, notes: '',
})
const tonight = { mode: 'window', instruments: {
  dob_8inch: [target('M45', 'Pleiades', 'messier', 95), target('Saturn', 'Saturn', 'planet', 60),
              target('SS Cyg', 'SS Cyg', 'variable', 50), target('M42', 'Orion Nebula', 'messier', 40),
              target('nowhere', 'Nowhere', 'messier', 30)],
  dwarf_mini: [target('M45', 'Pleiades', 'cluster', 90), target('M42', 'Orion Nebula', 'messier', 20)],
} }

const stubGl = () => {
  vi.stubGlobal('WebGLRenderingContext', function () {})
  const gl = new Proxy({}, { get: () => () => ({}) }) // every GL call is a no-op
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(gl)
}
const media = ({ reduce = false, coarse = false } = {}) => vi.stubGlobal('matchMedia', (q) => ({
  matches: (q === '(prefers-reduced-motion: reduce)' && reduce) || (q === '(pointer: coarse)' && coarse),
}))
const at = (date, extra = {}) => { vi.useFakeTimers({ toFake: ['Date'], ...extra }); vi.setSystemTime(date) }
const mounted = []
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
  localStorage.clear()
})
const mountPage = async ({ gl = true, ...props } = {}) => {
  if (gl) stubGl()
  const sky = useSkyView()
  const w = mount(SkyPage, {
    props: { sky, location, tonight, bestHour: '2026-10-05T23:00:00-05:00', ...props },
    attachTo: document.body,
  })
  mounted.push(w)
  await flushPromises()
  return { w, sky }
}
const rowNames = (w) => w.findAll('.sky-target-name').map((n) => n.text())
const ringLabels = (w) => w.findAll('.sky-ring').map((b) => b.attributes('aria-label'))
const chip = (w, label) => w.findAll('.sky-targets-filter button').find((b) => b.text() === label)
const row = (w, name) => w.findAll('.sky-target-row').find((r) => r.find('.sky-target-name').text() === name)

describe('SkyPage targets', () => {
  it('lists every displayable target once, best score first, with where it is at the shown time', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    expect(rowNames(w)).toEqual(['Pleiades', 'Saturn', 'SS Cyg', 'Orion Nebula', 'Nowhere'])
    const where = w.findAll('.sky-target-where').map((n) => n.text())
    expect(where[0]).toBe('28° ENE')
    expect(where[3]).toBe('below horizon')
    expect(where[4]).toBe('—')
  })

  it('rings exactly what the instrument filter leaves', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    expect(ringLabels(w)).toEqual(['Pleiades, messier, 28° up, ENE'])
    expect(w.findAll('.sky-edge')).toHaveLength(2) // Saturn and SS Cyg, above the view
    await chip(w, 'Dwarf Mini').trigger('click')
    expect(rowNames(w)).toEqual(['Pleiades', 'Orion Nebula'])
    expect(w.findAll('.sky-edge')).toHaveLength(0)
  })

  it('hides targets below the horizon when asked', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    await w.find('.sky-targets-up input').setValue(true)
    expect(rowNames(w)).toEqual(['Pleiades', 'Saturn', 'SS Cyg'])
  })

  it('says so when the filters leave nothing, and rings nothing', async () => {
    at(NIGHT)
    media({ reduce: true })
    const only = { mode: 'window', instruments: { dwarf_mini: [target('M42', 'Orion Nebula', 'messier', 20)] } }
    const { w } = await mountPage({ tonight: only })
    await w.find('.sky-targets-up input').setValue(true)
    expect(w.find('.sky-targets').text()).toContain('No targets match these filters')
    expect(w.findAll('.sky-ring')).toHaveLength(0)
  })

  it('turns to a picked target and keeps its tooltip up', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    await row(w, 'Saturn').trigger('click')
    expect(w.find('.sky-ring.active').attributes('aria-label')).toMatch(/^Saturn, planet/)
    expect(w.find('.sky-tip').text()).toContain('Saturn')
    expect(row(w, 'Saturn').classes()).toContain('active')
  })

  it("shows a ring's tooltip while its row is hovered", async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    await row(w, 'Pleiades').trigger('mouseenter')
    expect(w.find('.sky-tip').text()).toContain('Pleiades')
    await row(w, 'Pleiades').trigger('mouseleave')
    await flushPromises()
    expect(w.find('.sky-tip').exists()).toBe(false)
  })

  it('links each row to its details in Tonight, on the tab the list is filtered to', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    const details = (name) => w.find(`.sky-target-details[aria-label="${name} details in Tonight"]`)
    await details('Pleiades').trigger('click')
    expect(w.emitted('details').at(-1)).toEqual([{ id: 'M45', instrument: 'dob_8inch' }])
    await chip(w, 'Dwarf Mini').trigger('click')
    await details('Pleiades').trigger('click')
    expect(w.emitted('details').at(-1)).toEqual([{ id: 'M45', instrument: 'dwarf_mini' }])
    expect(w.find('.sky-ring.active').exists()).toBe(false) // the link doesn't also pick the target
  })

  it('puts a Tonight link in the picked target’s tooltip only', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    expect(w.find('.sky-tip-link').exists()).toBe(false)
    await row(w, 'Pleiades').trigger('click')
    const link = w.find('.sky-tip-link')
    expect(link.text()).toBe('Details in Tonight →')
    await link.trigger('click')
    expect(w.emitted('details').at(-1)).toEqual([{ id: 'M45', instrument: 'dob_8inch' }])
  })

  it('opened from Tonight, picks the target and keeps the time when it is up', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w, sky } = await mountPage({ focusId: 'Saturn' })
    const time = sky.time
    expect(w.find('.sky-target-row.active .sky-target-name').text()).toBe('Saturn')
    expect(w.emitted('focused')).toHaveLength(1)
    expect(sky.time).toBe(time)
    expect(sky.view.pitch).toBeGreaterThan(30) // turned up toward Saturn, 54° up
  })

  it('opened from Tonight for a target below the horizon, moves to its best time and says so', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w, sky } = await mountPage({ focusId: 'M42' })
    const { start, end } = sky.range
    const best = Date.parse(target('M42').bestTime)
    expect(sky.time).toBe(Math.min(end.getTime(), Math.max(start.getTime(), best)))
    expect(w.find('.sky-notice').text()).toMatch(/Orion Nebula/)
    expect(w.find('.sky-target-row.active .sky-target-name').text()).toBe('Orion Nebula')
  })

  it('waits for the plan before showing a target from Tonight', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage({ focusId: 'M45', tonight: null })
    expect(w.emitted('focused')).toBeUndefined()
    await w.setProps({ tonight })
    expect(w.emitted('focused')).toHaveLength(1)
    expect(w.find('.sky-target-row.active .sky-target-name').text()).toBe('Pleiades')
  })

  it('scrolls the list to a target picked before the panel shows it (from Tonight), centring it', async () => {
    at(NIGHT)
    media({ reduce: true })
    // jsdom has no layout: a 100px list of 50px rows, scrolled to the top
    const ROW = 50
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      const i = this.parentElement?.classList.contains('sky-target-list') ? [...this.parentElement.children].indexOf(this) : -1
      return { top: i < 0 ? 0 : i * ROW, height: i < 0 ? 100 : ROW, bottom: i < 0 ? 100 : (i + 1) * ROW }
    })
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100)
    const scrollTo = vi.fn()
    HTMLElement.prototype.scrollTo = scrollTo
    try {
      const { w } = await mountPage({ focusId: 'nowhere' }) // the fifth row
      expect(rowNames(w).indexOf('Nowhere')).toBe(4)
      expect(scrollTo).toHaveBeenLastCalledWith({ top: 4 * ROW - (100 - ROW) / 2, behavior: 'auto' })
      scrollTo.mockClear()
      await row(w, 'Pleiades').trigger('click') // already in view: no scroll
      expect(scrollTo).not.toHaveBeenCalled()
    } finally {
      delete HTMLElement.prototype.scrollTo
    }
  })

  it('hides and shows the list', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    const toggle = w.find('.sky-targets-toggle')
    expect(toggle.text()).toBe('Targets (5)')
    await toggle.trigger('click')
    expect(w.find('.sky-targets').exists()).toBe(false)
    await toggle.trigger('click')
    await w.find('.sky-targets-close').trigger('click')
    expect(w.find('.sky-targets').exists()).toBe(false)
  })

  it('still lists the targets without WebGL', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage({ gl: false })
    expect(w.find('.sky-nogl').text()).toContain('WebGL is unavailable')
    expect(rowNames(w)).toHaveLength(5)
  })

  it('shows loading and failure states', async () => {
    at(NIGHT)
    media({ reduce: true })
    const loading = await mountPage({ tonight: null, loading: true })
    expect(loading.w.find('.sky-targets').text()).toContain('loading targets…')
    const failed = await mountPage({ tonight: null, error: 'network down' })
    expect(failed.w.find('.sky-targets').text()).toContain('network down')
  })
})

const DAY = new Date('2026-10-05T18:00:00Z') // 13:00 CDT, before sunset
const timeText = (w) => w.find('.sky-time').text()

// Moved from the home sky tile's tests (small-kiosk): SkyStage and useSkyView behavior. Keep this block before the
// play tests: their fake setInterval takes jsdom's requestAnimationFrame timer with it, which stalls the GSAP intro.
const edgeLabels = (w) => w.findAll('.sky-edge').map((b) => b.attributes('aria-label')).sort()
// Where a sky marker sits on the stage: markers move by --x/--y (a transform), not left/top
const xy = (el) => ({ x: parseFloat(el.element.style.getPropertyValue('--x')),
                      y: parseFloat(el.element.style.getPropertyValue('--y')) })
const near = (a, b, tol) => expect(Math.abs(a - b)).toBeLessThan(tol)
const stageKey = (w, key) => w.find('.sky-stage').trigger('keydown', { key })
// How far the Pleiades ring sits from the centre of the 1000 × 385 jsdom stage: it grows as the view zooms in.
const spread = (w) => {
  const { x, y } = xy(w.find('.sky-ring'))
  return Math.hypot(x - 500, y - 192.5)
}

describe('SkyPage sky stage', () => {
  it('still rings the targets when the tonight plan is in instant mode', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage({ tonight: { ...tonight, mode: 'instant' } })
    expect(ringLabels(w)).toEqual(['Pleiades, messier, 28° up, ENE'])
  })

  it('splits the ring of a target both instruments list, and names both in its tooltip', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    const ring = w.find('.sky-ring')
    expect(ring.element.style.getPropertyValue('--ring-a')).toBe('#7aa2ff')
    expect(ring.element.style.getPropertyValue('--ring-b')).toBe('#f0abfc')
    await ring.trigger('mouseenter')
    const tip = w.find('.sky-tip')
    expect(tip.text()).toContain('Pleiades')
    expect(tip.text()).toContain('8" Dobsonian · Dwarf Mini')
    expect(tip.text()).toContain('Best at 1:00 AM')
    await ring.trigger('mouseleave')
    await flushPromises()
    expect(w.find('.sky-tip').exists()).toBe(false)
  })

  it('opens at the current time at night, in the site time zone', async () => {
    at(NIGHT)
    media({ reduce: true })
    expect(timeText((await mountPage()).w)).toBe('12:00 AM')
  })

  it('shows the site clock, not the viewer clock', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage({ location: { ...location, timezone: 'America/New_York' } })
    expect(timeText(w)).toBe('1:00 AM')
  })

  it('opens on the best dark hour in daytime when motion is reduced', async () => {
    at(DAY)
    media({ reduce: true })
    expect(timeText((await mountPage()).w)).toBe('11:00 PM')
  })

  it('opens at astronomical dusk in daytime before the forecast has loaded', async () => {
    at(DAY)
    media({ reduce: true })
    expect(timeText((await mountPage({ bestHour: null })).w)).toBe('8:52 PM')
  })

  it('plays the intro from sunset in daytime, and a key press stops it', async () => {
    at(DAY, { shouldAdvanceTime: true })
    media()
    const { w } = await mountPage()
    expect(timeText(w)).toBe('7:33 PM')
    await vi.waitFor(() => expect(timeText(w)).not.toBe('7:33 PM'), { timeout: 3000 })
    await stageKey(w, 'ArrowLeft')
    const stopped = timeText(w)
    await new Promise((r) => setTimeout(r, 300))
    expect(timeText(w)).toBe(stopped)
  })

  it('restarts in the new night when the location changes mid-intro', async () => {
    at(DAY, { shouldAdvanceTime: true })
    media()
    const { w, sky } = await mountPage()
    const seattle = { name: 'Seattle, WA', latitude: 47.61, longitude: -122.33, timezone: 'America/Los_Angeles' }
    await w.setProps({ location: seattle })
    await flushPromises()
    const range = nightRange(seattle, new Date())
    expect(w.find('.sky-range').attributes('min')).toBe(String(range.start.getTime()))
    await new Promise((r) => setTimeout(r, 300))
    expect(sky.time >= range.start.getTime() && sky.time <= range.end.getTime()).toBe(true)
  })

  it('turns to a target when its edge marker is clicked', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    expect(edgeLabels(w)).toEqual(['Turn to SS Cyg', 'Turn to Saturn'])
    await w.findAll('.sky-edge').find((b) => b.text().includes('Saturn')).trigger('click')
    expect(ringLabels(w).some((l) => l.startsWith('Saturn'))).toBe(true)
    expect(edgeLabels(w)).not.toContain('Turn to Saturn')
  })

  it('keeps edge markers from overlapping, favouring the best targets', async () => {
    at(NIGHT)
    media({ reduce: true })
    const crab = target('M1', 'Crab Nebula supernova remnant', 'messier', 20) // near M45 with a long name
    const { w } = await mountPage({ tonight: { ...tonight, instruments: { ...tonight.instruments, dwarf_mini: [crab] } } })
    for (let i = 0; i < 18; i++) await stageKey(w, 'ArrowLeft') // face away
    const chips = w.findAll('.sky-edge').map((b) => ({ ...xy(b), w: 7 * b.text().length + 20 }))
    expect(edgeLabels(w)).toContain('Turn to Pleiades')
    for (const [i, a] of chips.entries()) {
      for (const b of chips.slice(i + 1)) expect(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= 24).toBe(true)
    }
  })

  it('never draws a ring cut off by the stage edge', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    for (let i = 0; i < 36; i++) {
      for (const r of w.findAll('.sky-ring')) {
        const { x, y } = xy(r)
        expect(x >= 12 && x <= 988 && y >= 12 && y <= 373, `${x},${y}`).toBe(true) // jsdom stage is 1000 × 385
      }
      await stageKey(w, i % 2 ? 'ArrowRight' : 'ArrowUp')
    }
  })

  it('zooms with the + and − buttons and keys, between the full field and 4×', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    const zoomIn = w.find('[aria-label="zoom in"]')
    const zoomOut = w.find('[aria-label="zoom out"]')
    const wide = spread(w)
    expect(zoomOut.attributes('disabled')).toBeDefined()
    await zoomIn.trigger('click')
    expect(spread(w)).toBeGreaterThan(wide * 1.3)
    for (let i = 0; i < 6; i++) await zoomIn.trigger('click')
    expect(zoomIn.attributes('disabled')).toBeDefined()
    near(spread(w) / wide, 4.5, 0.5) // 143° → 36°: stereographic magnifies by tan(35.7°) / tan(8.9°) ≈ 4.6
    await stageKey(w, '-')
    expect(spread(w)).toBeLessThan(wide * 3.5)
    for (let i = 0; i < 6; i++) await stageKey(w, '-')
    near(spread(w), wide, 0.01)
    await stageKey(w, '+')
    expect(spread(w)).toBeGreaterThan(wide * 1.3)
  })

  it('zooms with a plain scroll', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    const wide = spread(w)
    const wheel = new WheelEvent('wheel', { deltaY: -100, cancelable: true })
    w.find('.sky-stage').element.dispatchEvent(wheel)
    await flushPromises()
    expect(wheel.defaultPrevented).toBe(true)
    expect(spread(w)).toBeGreaterThan(wide * 1.1)
  })

  it('zooms with a two-finger pinch', async () => {
    at(NIGHT)
    media({ reduce: true, coarse: true })
    const { w, sky } = await mountPage()
    const stage = w.find('.sky-stage').element
    const pointer = (type, pointerId, clientX) =>
      stage.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerId, clientX, clientY: 200 }))
    const wide = spread(w)
    pointer('pointerdown', 1, 400)
    pointer('pointerdown', 2, 500)
    pointer('pointermove', 2, 600) // fingers twice as far apart
    await flushPromises()
    near(spread(w) / wide, 2, 0.3)
    const zoom = sky.view.zoom
    pointer('pointerup', 2, 600)
    pointer('pointerup', 1, 400)
    pointer('pointerdown', 3, 400)
    pointer('pointermove', 3, 700) // one finger alone turns the sky but doesn't zoom
    await flushPromises()
    expect(sky.view.zoom).toBe(zoom)
  })

  it('tilts with a two-finger vertical drag, and says how to zoom on the first touch', async () => {
    at(NIGHT)
    media({ reduce: true, coarse: true })
    const { w } = await mountPage()
    const stage = w.find('.sky-stage').element
    const pointer = (type, pointerId, clientY) => stage.dispatchEvent(
      Object.assign(new Event(type, { bubbles: true }), { pointerId, pointerType: 'touch', clientX: 400 + 100 * pointerId, clientY }))
    const top = () => xy(w.find('.sky-ring')).y
    const before = top()
    pointer('pointerdown', 1, 100)
    await flushPromises()
    expect(w.find('.sky-hint').text()).toBe('Pinch to zoom')
    pointer('pointerdown', 2, 100)
    pointer('pointermove', 1, 160)
    pointer('pointermove', 2, 160) // both fingers 60px down: the sky follows them, so the view tilts up
    await flushPromises()
    expect(top()).toBeGreaterThan(before + 30)
  })

  it('turns the view with the arrow keys', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    const x = () => xy(w.find('.sky-ring')).x
    const before = x()
    await stageKey(w, 'ArrowRight')
    expect(x()).toBeLessThan(before)
  })

  it('faces the #1 target when the plan arrives after the page opened', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage({ tonight: null })
    expect(w.findAll('.sky-ring')).toHaveLength(0)
    await w.setProps({ tonight })
    await flushPromises()
    expect(ringLabels(w)).toEqual(['Pleiades, messier, 28° up, ENE'])
  })

  it('announces the time and how many targets are up once the time settles', async () => {
    at(NIGHT, { toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    media({ reduce: true })
    const { w } = await mountPage()
    vi.advanceTimersByTime(500)
    await flushPromises()
    expect(w.find('.sky-stage [role="status"]').text()).toBe('12:00 AM, 3 of 4 targets above the horizon')
  })
})
const label = (ms) => fmtTime(toLocalIso(new Date(ms), location.timezone))
const button = (w, text) => w.findAll('.sky-timebar button').find((b) => b.text() === text)

describe('SkyPage time controls', () => {
  it("steps by an hour on the scrubber's grid, and stays inside the night", async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w, sky } = await mountPage()
    await w.find('[aria-label="Forward one hour"]').trigger('click')
    expect(timeText(w)).toBe(label(stepTime(NIGHT.getTime(), sky.range, 3_600_000)))
    for (let i = 0; i < 12; i++) await w.find('[aria-label="Back one hour"]').trigger('click')
    expect(sky.time).toBe(sky.range.start.getTime())
  })

  it('jumps to now and to the best hour', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    await w.find('[aria-label="Forward one hour"]').trigger('click')
    await button(w, 'Now').trigger('click')
    expect(timeText(w)).toBe('12:00 AM')
    await button(w, 'Best').trigger('click')
    expect(timeText(w)).toBe('11:00 PM')
  })

  it('hides Best until there is a best hour, and disables Now outside the night', async () => {
    at(DAY)
    media({ reduce: true })
    const { w } = await mountPage({ bestHour: null })
    expect(button(w, 'Best')).toBeUndefined()
    expect(button(w, 'Now').attributes('disabled')).toBeDefined()
  })

  it('plays an hour per second with reduced motion, and stops at sunrise', async () => {
    at(NIGHT, { toFake: ['Date', 'setInterval', 'clearInterval'] })
    media({ reduce: true })
    const { w, sky } = await mountPage()
    await w.find('[aria-label="Play the night"]').trigger('click')
    vi.advanceTimersByTime(2000)
    await flushPromises()
    expect(sky.time).toBe(NIGHT.getTime() + 2 * 3_600_000)
    vi.advanceTimersByTime(20_000)
    await flushPromises()
    expect(sky.time).toBe(sky.range.end.getTime())
    expect(w.find('[aria-label="Play the night"]').exists()).toBe(true)
  })

  it('pauses when the scrubber moves, and plays from sunset when started at sunrise', async () => {
    at(NIGHT, { toFake: ['Date', 'setInterval', 'clearInterval'] })
    media({ reduce: true })
    const { w, sky } = await mountPage()
    await w.find('[aria-label="Play the night"]').trigger('click')
    const t = sky.range.start.getTime() + 10 * 60_000
    await w.find('.sky-range').setValue(String(t))
    vi.advanceTimersByTime(2000)
    await flushPromises()
    expect(sky.time).toBe(t)
    expect(w.find('[aria-label="Play the night"]').exists()).toBe(true)
    sky.setTime(sky.range.end.getTime())
    await w.find('[aria-label="Play the night"]').trigger('click')
    expect(sky.time).toBe(sky.range.start.getTime())
  })
})

const openLayers = (w) => w.findAll('.sky-toolbar button').find((b) => b.text() === 'Layers').trigger('click')
const layerBox = (w, text) => w.findAll('.sky-layers-menu label').find((l) => l.text() === text).find('input')

describe('SkyPage layers', () => {
  it('draws deep-sky markers only with their layer on, and remembers the choice', async () => {
    at(NIGHT)
    media({ reduce: true })
    const first = await mountPage()
    expect(first.w.findAll('.sky-dso')).toHaveLength(0)
    await openLayers(first.w)
    await layerBox(first.w, 'Deep-sky catalogue').setValue(true)
    expect(first.w.findAll('.sky-dso').length).toBeGreaterThan(0)
    expect(JSON.parse(localStorage.getItem('astrodash.skyLayers')).deepSky).toBe(true)
    const again = await mountPage()
    expect(again.w.findAll('.sky-dso').length).toBeGreaterThan(0)
  })

  it('hides the constellation names with their layer off', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    expect(w.findAll('.sky-name').length).toBeGreaterThan(0)
    await openLayers(w)
    await layerBox(w, 'Constellation names').setValue(false)
    expect(w.findAll('.sky-name')).toHaveLength(0)
  })

  it('names the brightest stars, and fainter named stars from 2× zoom', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w, sky } = await mountPage()
    await openLayers(w)
    await layerBox(w, 'Star names').setValue(true)
    Object.assign(sky.view, { yaw: 0, pitch: 30 }) // north, with Polaris 29° up
    await flushPromises()
    const faint = new Set(skyData.starNames.filter(([, , , mag]) => mag > 2).map(([name]) => name))
    const names = () => w.findAll('.sky-star-name').map((s) => s.text())
    expect(names()).toContain('Polaris')
    expect(names().some((n) => faint.has(n))).toBe(false)
    sky.view.zoom = 2
    await flushPromises()
    expect(names().some((n) => faint.has(n))).toBe(true)
  })

  it('falls back to the default layers when storage is unavailable', async () => {
    at(NIGHT)
    media({ reduce: true })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied') })
    const { w } = await mountPage()
    expect(w.findAll('.sky-name').length).toBeGreaterThan(0)
    await openLayers(w)
    await layerBox(w, 'Deep-sky catalogue').setValue(true)
    expect(w.findAll('.sky-dso').length).toBeGreaterThan(0)
  })
})

const searchBox = (w) => w.find('.sky-search-input')
const find = async (w, text) => {
  await searchBox(w).setValue(text)
  await searchBox(w).trigger('keydown', { key: 'Enter' })
}

describe('SkyPage search', () => {
  it('turns to a found star and marks it', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    await find(w, 'polaris')
    expect(w.find('.sky-pick').exists()).toBe(true)
    expect(w.find('.sky-tip').text()).toContain('Polaris')
  })

  it('shows the alias a result was found by', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    await searchBox(w).setValue('whirlpool')
    const first = w.find('.sky-search-list li')
    expect(first.find('strong').text()).toBe('M51')
    expect(first.find('.sky-search-alias').text()).toBe('· Whirlpool Galaxy')
    await searchBox(w).setValue('vega')
    expect(w.find('.sky-search-list li .sky-search-alias').exists()).toBe(false)
  })

  it('says when the pick is below the horizon', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    await find(w, 'acrux') // never rises at 29°N
    expect(w.find('.sky-notice').text()).toBe('Acrux is below the horizon at 12:00 AM')
    expect(w.find('.sky-pick').exists()).toBe(false)
  })

  it('moves through results with the arrow keys and clears with Escape', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    await searchBox(w).setValue('veil')
    await searchBox(w).trigger('keydown', { key: 'ArrowDown' })
    await searchBox(w).trigger('keydown', { key: 'Enter' })
    expect(searchBox(w).element.value).toBe('Veil Nebula (Western)')
    await searchBox(w).trigger('keydown', { key: 'Escape' })
    expect(searchBox(w).element.value).toBe('')
    expect(w.find('.sky-pick').exists()).toBe(false)
  })

  it('focuses the search box with /', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w } = await mountPage()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))
    expect(document.activeElement).toBe(searchBox(w).element)
  })

  it('re-opens the sky in the new night and drops the pick when the location changes', async () => {
    at(NIGHT)
    media({ reduce: true })
    const { w, sky } = await mountPage()
    await find(w, 'polaris')
    const seattle = { name: 'Seattle, WA', latitude: 47.61, longitude: -122.33, timezone: 'America/Los_Angeles' }
    await w.setProps({ location: seattle })
    await flushPromises()
    expect(sky.range.start.getTime()).toBe(nightRange(seattle, new Date()).start.getTime())
    expect(w.find('.sky-pick').exists()).toBe(false)
  })
})

