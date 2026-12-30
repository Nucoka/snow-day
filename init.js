// Snow Day 9 — снег, снеговики и ветер для OpenCode Desktop 2.x
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

// ───── Настройки по умолчанию: всё меняется на странице «Снег» в настройках ─────
const DEFAULTS = {
  enabled: true,
  ledge: true, // снег на поле чата
  wind: true,
  outfit: true, // шляпа и шарф
  shatter: true,
  flakes: 1.1, // снежинок на 10000 px² окна
  pileRate: 0.8,
  maxDepth: 64,
  windEvery: 35,
  breakSpeed: 750, // скорость броска, при которой ком разбивается
  sidebar: 248,
  session: { x: 0, y: 0, w: 720 },
  draft: { x: 0, y: 0, w: 880 },
}
const CFG = { ...DEFAULTS, windWhenAverage: 26, windTime: 4.2, maxBalls: 14, maxR: 34 }

const COL = 8
const G = 900
const TAU = Math.PI * 2
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const n = (v) => Math.round(v * 10) / 10

// ───── Мир ─────
const field = () => ({ x: 0, w: 0, y: 0, snow: [], round: 0 })

function makeWorld() {
  return { w: 0, h: 0, floor: field(), ledge: { ...field(), round: 14 }, balls: [], bits: [], spray: [], drag: null, hover: null, deposit: 0 }
}

function setField(f, x, w, y, base) {
  f.x = x
  f.y = y
  if (f.w === w && f.snow.length) return
  f.w = w
  f.snow = Array.from({ length: Math.ceil(w / COL) }, (_, i) => f.snow[i] ?? base)
}

const colOf = (f, x) => clamp(Math.floor((x - f.x) / COL), 0, f.snow.length - 1)
const over = (f, x) => x >= f.x && x <= f.x + f.w

function depth(f, x) {
  const last = f.snow.length - 1
  const t = clamp((x - f.x) / COL - 0.5, 0, last)
  const i = Math.floor(t)
  const d = f.snow[i] * (1 - (t - i)) + f.snow[Math.min(last, i + 1)] * (t - i)
  const edge = Math.min(x - f.x, f.x + f.w - x)
  return f.round && edge < f.round ? d * Math.sqrt(Math.max(0, edge) / f.round) : d
}

const top = (f, x) => f.y - depth(f, x)
// Что находится под точкой: уступ чата или низ окна
const under = (W, x, y) => (W.ledge.w && over(W.ledge, x) && y <= W.ledge.y + 2 ? W.ledge : W.floor)

function add(f, x, v) {
  if (!over(f, x)) return
  const i = colOf(f, x)
  f.snow[i] = Math.min(CFG.maxDepth, f.snow[i] + v)
}

function throwSnow(W, x, y, mass, vx, vy, count) {
  for (let i = 0; i < count; i++) {
    // если комочков слишком много, снег не теряется: сразу ложится на место
    if (W.bits.length >= 220) return add(under(W, x, y), x, (mass / count) * (count - i))
    W.bits.push({
      x: x + (Math.random() - 0.5) * 10,
      y: y - 2,
      vx: vx + (Math.random() - 0.5) * 110,
      vy: vy - 40 - Math.random() * 130,
      r: 1.2 + Math.random() * 2.4,
      mass: mass / count,
    })
  }
}

// Весь снег с уступа осыпается с того места, где лежал, и дальше падает сам
function crumble(W, f) {
  for (let i = 0; i < f.snow.length; i += 2) {
    const a = f.snow[i] || 0
    const b = f.snow[i + 1] || 0
    const mass = a + b
    f.snow[i] = 0
    if (i + 1 < f.snow.length) f.snow[i + 1] = 0
    if (mass < 0.5) continue
    const count = clamp(Math.ceil(mass / 14), 1, 4)
    for (let k = 0; k < count && W.bits.length < 420; k++)
      W.bits.push({
        x: f.x + i * COL + Math.random() * COL * 2,
        y: f.y - Math.random() * Math.max(a, b),
        vx: (Math.random() - 0.5) * 50,
        vy: -Math.random() * 70 + Math.random() * 40,
        r: 1.6 + Math.random() * 2.8,
        mass: mass / count,
      })
  }
}

// ───── Где сейчас поле чата ─────
// Высота набранного текста: перенос по словам, как в самом поле
function textLines(text, width) {
  const perLine = Math.max(10, Math.floor(width / 7.75))
  let lines = 0
  for (const part of String(text || "").split("\n")) {
    let used = 0
    lines++
    for (const word of part.split(" ")) {
      const len = word.length
      if (used && used + 1 + len > perLine) {
        lines++
        used = 0
      }
      used += (used ? 1 : 0) + len
      while (used > perLine) {
        lines++
        used -= perLine
      }
    }
  }
  return lines
}

// на сколько поле выросло по сравнению с пустым (выше 180 px текст уже прокручивается)
const grownBy = (lines) => clamp(lines * 21 + 24, 45, 180) - 45

// Снеговик: не выше трёх комов, верхний не больше нижнего
const level = (b) => (b.on ? 1 + level(b.on) : 0)
const carries = (W, o) => W.balls.some((c) => c.on === o)

function tryStack(W, b) {
  if (carries(W, b)) return false
  for (const o of W.balls) {
    if (o === b || level(o) >= 2 || b.r > o.r * 1.12 || carries(W, o)) continue
    if (Math.abs(b.x - o.x) < o.r * 0.75 && b.y + b.r >= o.y - o.r - 6 && b.y < o.y - o.r * 0.5) {
      b.on = o
      b.vx = b.vy = 0
      return true
    }
  }
  return false
}

// Ком разлетается на куски; снег из него не пропадает, а ложится вокруг
function shatter(W, b, vx, vy) {
  W.balls = W.balls.filter((o) => o !== b)
  for (const o of W.balls) if (o.on === b) o.on = null
  const count = clamp(Math.round(b.r * 0.9), 6, 30)
  const mass = (Math.PI * b.r * b.r) / COL / count
  for (let i = 0; i < count; i++) {
    const x = b.x + (Math.random() - 0.5) * b.r
    const y = b.y + (Math.random() - 0.5) * b.r - 3
    if (W.bits.length >= 260) {
      add(under(W, x, y), x, mass)
      continue
    }
    const a = Math.random() * TAU
    const speed = 60 + Math.random() * 260
    W.bits.push({
      x,
      y,
      vx: vx * 0.25 + Math.cos(a) * speed,
      vy: -Math.abs(vy) * 0.15 + Math.sin(a) * speed - 90,
      r: 1.5 + Math.random() * Math.max(2, b.r * 0.2),
      mass,
    })
  }
}

// Брошенный ком сносит то, во что попал. Возвращает true, если было попадание.
function strike(W, b) {
  for (const o of W.balls) {
    if (o === b || Math.hypot(o.x - b.x, o.y - b.y) > (o.r + b.r) * 0.95) continue
    o.on = null
    o.vx = b.vx * 0.55
    o.vy = -120 - Math.random() * 120
    for (const c of W.balls)
      if (c.on === o) {
        c.on = null
        c.vx = b.vx * 0.3
        c.vy = -200
      }
    shatter(W, b, b.vx, b.vy)
    return true
  }
  return false
}

// Ком вбирает снег из-под себя: на его пути остаётся голый след
function collect(f, b, moved) {
  const d = Math.abs(moved)
  if (d < 0.05 || b.r >= CFG.maxR || !over(f, b.x)) return
  let taken = 0
  for (let i = colOf(f, b.x - b.r * 0.6); i <= colOf(f, b.x + b.r * 0.6); i++) {
    const bite = Math.min(f.snow[i], d * 1.6)
    f.snow[i] -= bite
    taken += bite
  }
  b.r = Math.min(CFG.maxR, Math.sqrt(b.r * b.r + (taken * COL) / Math.PI))
}

function stepBalls(W, dt) {
  const held = W.drag && W.drag.ball
  for (const b of [...W.balls].sort((a, c) => c.y - a.y)) {
    if (b === held) continue
    if (b.on) {
      if (!W.balls.includes(b.on) || b.on === held) b.on = null
      else {
        b.x += (b.on.x - b.x) * 0.3
        b.y += (b.on.y - b.on.r - b.r * 0.7 - b.y) * 0.5
        continue
      }
    }
    const f = under(W, b.x, b.y)
    b.vy += G * dt
    b.x += b.vx * dt
    b.y += b.vy * dt
    const speed = Math.hypot(b.vx, b.vy)
    if (b.thrown && CFG.shatter) {
      if (speed > CFG.breakSpeed * 0.45 && strike(W, b)) continue
      const wall = b.x < b.r || b.x > W.w - b.r
      const floor = over(f, b.x) && b.y + b.r >= top(f, b.x) + 3
      if ((wall || floor) && speed > CFG.breakSpeed * 0.6) {
        b.x = clamp(b.x, b.r, W.w - b.r)
        shatter(W, b, b.vx, b.vy)
        continue
      }
    }
    if (b.vy > 0 && !b.thrown && tryStack(W, b)) continue
    if (b.x < b.r || b.x > W.w - b.r) {
      b.x = clamp(b.x, b.r, W.w - b.r)
      b.vx *= -0.5
    }
    // с края уступа ком падает вниз
    if (f === W.ledge && !over(f, b.x)) continue
    const ground = top(f, b.x) + 3
    if (b.y + b.r >= ground) {
      b.y = ground - b.r
      b.thrown = false
      b.vy = b.vy > 160 ? -b.vy * 0.25 : 0
      const slope = (top(f, b.x + 8) - top(f, b.x - 8)) / 16
      if (over(f, b.x - 10) && over(f, b.x + 10)) b.vx += slope * G * 0.3 * dt
      b.vx *= Math.pow(0.12, dt)
      if (Math.abs(b.vx) < 6 && Math.abs(slope) < 0.3) b.vx = 0
      collect(f, b, b.vx * dt)
    }
    b.angle += (b.vx * dt) / b.r
  }
  for (let i = 0; i < W.balls.length; i++)
    for (let j = i + 1; j < W.balls.length; j++) {
      const a = W.balls[i]
      const c = W.balls[j]
      if (a.on || c.on || a === held || c === held) continue
      const dx = c.x - a.x
      const dist = Math.hypot(dx, c.y - a.y) || 1
      const overlap = a.r + c.r - dist
      if (overlap <= 0) continue
      const ma = a.r * a.r
      const mc = c.r * c.r
      const nx = dx / dist
      a.x -= nx * overlap * (mc / (ma + mc))
      c.x += nx * overlap * (ma / (ma + mc))
      const rel = (c.vx - a.vx) * nx
      if (rel < 0) {
        a.vx += nx * rel * 1.3 * (mc / (ma + mc))
        c.vx -= nx * rel * 1.3 * (ma / (ma + mc))
      }
    }
}

function settle(f, dt) {
  const s = f.snow
  for (let i = 0; i < s.length - 1; i++) {
    const d = s[i] - s[i + 1]
    if (Math.abs(d) <= 5) continue
    const move = (Math.abs(d) - 5) * 0.3 * Math.sign(d)
    s[i] -= move
    s[i + 1] += move
  }
  for (let i = 1; i < s.length - 1; i++) s[i] += ((s[i - 1] + s[i + 1]) / 2 - s[i]) * Math.min(1, dt * 1.5)
}

function stepWorld(W, dt) {
  if (!W.floor.snow.length) return
  const fields = W.ledge.w ? [W.floor, W.ledge] : [W.floor]
  W.deposit += (dt * CFG.pileRate) / 1.5
  while (W.deposit >= 1) {
    W.deposit -= 1
    for (const f of fields)
      for (let k = 0; k < f.snow.length; k++) {
        const x = f.x + Math.random() * f.w
        add(f, x - COL, 0.35)
        add(f, x, 0.8)
        add(f, x + COL, 0.35)
      }
  }
  for (const f of fields) settle(f, dt)

  W.bits = W.bits.filter((p) => {
    const f = under(W, p.x, p.y)
    p.vy += G * 0.6 * dt
    p.x += p.vx * dt
    p.y += p.vy * dt
    if (p.x < 0 || p.x > W.w) return false
    if (p.vy > 0 && over(f, p.x) && p.y >= top(f, p.x)) {
      add(f, p.x, p.mass)
      return false
    }
    return p.y < W.h + 10
  })

  stepBalls(W, dt)

  if (W.drag) {
    W.drag.idle += dt
    if (W.drag.idle > 8) release(W)
  }
}

// ───── Ветер ─────
function gustAt(gust, u) {
  if (!gust) return 0
  const along = gust.dir > 0 ? u : 1 - u
  const behind = (gust.t / CFG.windTime) * 2.6 - 0.15 - along
  if (behind <= 0) return 0
  const fade = clamp((CFG.windTime - gust.t) / 0.8, 0, 1)
  const flutter = 0.8 + 0.2 * Math.sin(gust.t * 13 - along * 17) + 0.12 * Math.sin(gust.t * 29 + along * 41)
  return Math.min(1, behind * 7) * Math.exp(-behind * 1.1) * fade * flutter
}

function blow(W, gust, dt) {
  if (gust) {
    for (const f of [W.floor, W.ledge]) {
      if (!f.w) continue
      const cols = f.snow.length
      for (let i = 0; i < cols; i++) {
        const x = f.x + i * COL + COL / 2
        const s = gustAt(gust, x / W.w)
        if (s < 0.05 || f.snow[i] < 0.6) continue
        const crest = f.snow[i] - (f.snow[Math.max(0, i - 2)] + f.snow[Math.min(cols - 1, i + 2)]) / 2
        const lost = Math.min(f.snow[i] - 0.3, f.snow[i] * s * dt * (2.6 + clamp(crest * 0.25, -1, 1.5)) * (gust.power || 1))
        if (lost <= 0) continue
        f.snow[i] -= lost
        const to = x + gust.dir * (24 + Math.random() * 48)
        if (over(f, to)) add(f, to, gust.power ? 0 : lost * 0.2)
        else if (f === W.ledge && Math.random() < 0.3) throwSnow(W, to, f.y, lost, gust.dir * 160, 0, 1) // сдуло с чата вниз
        if (W.spray.length < 260 && Math.random() < lost * 0.7 + s * 0.04)
          W.spray.push({
            x,
            y: top(f, x) - 1,
            vx: gust.dir * (60 + Math.random() * 120),
            vy: -20 - Math.random() * 150 * s,
            p: Math.random() * TAU,
            r: 0.7 + Math.random() * 1.8,
            life: 0.7 + Math.random() * 1.1,
          })
      }
    }
    for (const b of W.balls) {
      if (b.on || (W.drag && W.drag.ball === b) || carries(W, b)) continue
      b.vx += gust.dir * gustAt(gust, b.x / W.w) * (5200 / b.r) * dt
    }
  }
  W.spray = W.spray.filter((p) => {
    const s = gust ? gustAt(gust, clamp(p.x / W.w, 0, 1)) : 0
    p.vx += ((gust ? gust.dir * (90 + 520 * s) : 0) - p.vx) * Math.min(1, dt * 3)
    p.vy += (110 + Math.sin(p.life * 11 + p.p) * 380 * s) * dt
    p.x += p.vx * dt
    p.y += p.vy * dt
    p.life -= dt
    return p.life > 0 && p.x > -20 && p.x < W.w + 20 && p.y < W.h + 4
  })
}

// ───── Мышь ─────
let nextId = 1
const newBall = (x, y, r) => ({ id: nextId++, x, y, r, vx: 0, vy: 0, angle: 0, on: null })

function hitZones(W) {
  if (W.drag) return W.drag.zones
  const zones = []
  const step = 48
  for (const [name, f] of [["f", W.floor], ["l", W.ledge]]) {
    for (let x = f.x; x < f.x + f.w; x += step) {
      const end = Math.min(f.x + f.w, x + step)
      let high = f.y
      for (let px = x; px <= end; px += COL) high = Math.min(high, top(f, px))
      if (f.y - high < 4) continue
      zones.push({ key: `${name}${Math.round(x - f.x)}`, x, y: high - 6, w: end - x, h: f.y - high + 6 })
    }
  }
  for (const b of W.balls)
    zones.push({ key: `b${b.id}`, x: b.x - b.r - 3, y: b.y - b.r - 3, w: b.r * 2 + 6, h: b.r * 2 + 6, ball: b })
  return zones
}

function release(W) {
  const d = W.drag
  if (!d) return
  W.drag = null
  const b = d.ball
  if (!b || !d.moved) return
  const still = Date.now() - d.time > 120 // курсор остановился перед отпусканием
  b.vx = still ? 0 : clamp(d.vx, -1800, 1800)
  b.vy = still ? 0 : clamp(d.vy, -1800, 1800)
  b.thrown = Math.hypot(b.vx, b.vy) >= CFG.breakSpeed
  if (!b.thrown && tryStack(W, b)) b.vx = 0
}

// Из перекрывающихся комов берём тот, к центру которого ближе курсор
function ballAt(W, x, y) {
  let best = null
  let score = 1.3
  for (const b of W.balls) {
    const s = Math.hypot(x - b.x, y - b.y) / b.r
    if (s < score) {
      best = b
      score = s
    }
  }
  return best
}

// Выбить снег выше курсора: он летит туда, куда ведут мышью
function sweep(W, x, y, dx, dy, f = under(W, x, y)) {
  if (!over(f, x)) return
  let taken = 0
  for (let px = x - 14; px <= x + 14; px += COL) {
    if (!over(f, px)) continue
    const i = colOf(f, px)
    const cut = Math.min(f.snow[i], f.snow[i] - Math.max(0, f.y - y - 4))
    if (cut <= 0) continue
    f.snow[i] -= cut
    taken += cut
  }
  // потянули ниже кромки чата — снег переваливается через край и летит вниз
  const down = f === W.ledge && y > f.y - 6 && dy > 0
  if (taken > 0.5)
    throwSnow(W, x + Math.sign(dx) * 24, down ? f.y + 8 : Math.min(y, f.y - 4), taken, clamp(dx * 34, -460, 460), clamp(dy * 6, -60, 160), clamp(Math.ceil(taken / 8), 2, 8))
}

function pointerDown(W, zone, e) {
  if (e.button && e.button !== "left") return
  const x = zone.x + e.x
  const y = zone.y + e.y
  const ball = ballAt(W, x, y)
  W.drag = {
    zones: hitZones(W),
    ball,
    moved: false,
    ox: ball ? x - ball.x : 0,
    oy: ball ? y - ball.y : 0,
    x,
    y,
    startX: x,
    startY: y,
    field: under(W, x, y),
    sweeping: false,
    vx: 0,
    vy: 0,
    time: Date.now(),
    idle: 0,
  }
}

function pointerDrag(W, zone, e) {
  const d = W.drag
  if (!d) return
  const x = zone.x + e.x
  const y = zone.y + e.y
  const now = Date.now()
  const dt = Math.max(0.016, (now - d.time) / 1000)
  const dx = x - d.x
  const dy = y - d.y
  d.vx = d.vx * 0.5 + (dx / dt) * 0.5
  d.vy = d.vy * 0.5 + (dy / dt) * 0.5
  d.x = x
  d.y = y
  d.time = now
  d.idle = 0

  // вбок по снегу — лепим ком, вниз — сгребаем снег
  if (!d.ball && !d.sweeping) {
    const ax = Math.abs(x - d.startX)
    const ay = y - d.startY
    if (ay > 8 && ay > ax) d.sweeping = true
    else if (ax > 6 && W.balls.length < CFG.maxBalls) {
      d.ball = newBall(x, top(d.field, x) - 5, 5)
      W.balls.push(d.ball)
    }
  }
  if (d.sweeping) return sweep(W, x, y, dx, dy, d.field)
  const b = d.ball
  if (!b) return
  // простой щелчок снеговика не разбирает
  if (!d.moved && Math.hypot(x - d.startX, y - d.startY) < 4) return
  if (!d.moved) {
    d.moved = true
    b.on = null
    b.thrown = false
  }
  const nx = clamp(x - d.ox, b.r, W.w - b.r)
  const ny = y - d.oy
  const moved = nx - b.x
  const f = under(W, nx, Math.min(b.y, ny))
  b.x = nx
  const ground = over(f, nx) ? top(f, nx) : W.h
  if (ny + b.r < ground - 4 || ny > f.y + 20) b.y = ny // в воздухе
  else {
    collect(f, b, moved)
    b.angle += moved / b.r
    b.y = ground - b.r + 3
  }
}

function pointerHover(W, zone, e) {
  if (W.drag) return
  const x = zone.x + e.x
  const y = zone.y + e.y
  const last = W.hover && Date.now() - W.hover.time < 200 ? W.hover : null
  const dx = last ? x - last.x : 0
  const dy = last ? y - last.y : 0
  W.hover = { x, y, time: Date.now() }
  const b = zone.ball
  if (b) {
    if (!b.on && !carries(W, b)) b.vx += clamp(dx * 3, -40, 40)
  } else sweep(W, x, y, dx, dy)
}

// ───── Рисование ─────
const circle = (x, y, r, fill) => ({ kind: "circle", center: [x, y], radius: r, fill })
const poly = (points, fill) => ({ kind: "polygon", points, fill })
/** @returns {any} */
const line = (x1, y1, x2, y2, color, width) => ({ kind: "line", from: [x1, y1], to: [x2, y2], color, width, cap: "round" })
const dotPath = (x, y, r) => `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0z`
/** @returns {{snow: `#${string}`, shade: `#${string}`, flake: `#${string}`}} */
const palette = (dark) =>
  dark
    ? { snow: "#e6e6e9", shade: "#c9cad1", flake: "#e6e6e9" }
    : { snow: "#f4f7fd", shade: "#c5d1e8", flake: "#9fb0d0" }

function drawField(out, f, c) {
  if (!f.w) return
  const points = []
  for (let x = f.x; x < f.x + f.w; x += 6) points.push([n(x), n(top(f, x))])
  points.push([n(f.x + f.w), n(top(f, f.x + f.w))])
  const base = [n(f.x), n(f.y)]
  const end = [n(f.x + f.w), n(f.y)]
  out.push(poly([base, ...points.map(([x, y]) => [x, Math.min(f.y, y - (f.y - y > 1 ? 1.5 : 0))]), end], c.snow + "66"))
  out.push(poly([base, ...points, end], c.snow))
}

function drawBall(out, b, c) {
  out.push(circle(b.x, b.y, b.r, c.shade))
  out.push(circle(b.x - b.r * 0.08, b.y - b.r * 0.1, b.r * 0.88, c.snow))
  if (b.r > 10)
    for (let i = 0; i < 3; i++) {
      const a = b.angle + i * 2.2
      out.push(circle(b.x + Math.cos(a) * b.r * 0.62, b.y + Math.sin(a) * b.r * 0.62, b.r * 0.08, c.shade))
    }
}

// Лицо получает верхний ком; подходит и двухэтажный, и трёхэтажный снеговик
function drawFace(out, W, head, time) {
  const body = head.on
  if (!body || carries(W, head)) return
  const { x, y, r } = head
  const coal = "#26262c"
  for (const s of [-1, 1]) {
    const x2 = body.x + s * (body.r + 18)
    const y2 = body.y - 12 + (s > 0 ? Math.sin(time * 2.5) * 2 : 0)
    out.push(line(body.x + s * body.r * 0.85, body.y, x2, y2, "#8b6b4c", 2.6))
    out.push(line(x2 - s * 6, y2 + 4, x2 - s * 4, y2 - 6, "#8b6b4c", 1.6))
    const ex = x + s * r * 0.34
    if (time % 4 > 3.85) out.push(line(ex - 2, y - r * 0.18, ex + 2, y - r * 0.18, coal, 1.4))
    else out.push(circle(ex, y - r * 0.18, Math.max(1.2, r * 0.12), coal))
  }
  out.push(poly([[x, y], [x + r * 1.05, y + r * 0.18], [x, y + r * 0.28]], "#ee7b45"))
  out.push(circle(body.x, body.y - body.r * 0.25, Math.max(1.2, body.r * 0.11), coal))
  out.push(circle(body.x, body.y + body.r * 0.2, Math.max(1.2, body.r * 0.11), coal))
  if (!CFG.outfit) return
  const ny = y + r * 0.88
  const wave = Math.sin(time * 2.5) * 1.5
  out.push(line(x - r * 0.7, ny - 1, x + r * 0.7, ny - 1, "#d9463f", Math.max(3, r * 0.32)))
  out.push(line(x + r * 0.45, ny, x + r * 0.8 + wave, ny + r * 0.95, "#c23a35", Math.max(2.5, r * 0.28)))
  const hat = y - r * 0.8
  out.push(line(x - r * 0.9, hat, x + r * 0.9, hat, "#3b4052", Math.max(2.5, r * 0.22)))
  out.push({ kind: "rect", rect: [x - r * 0.55, hat - r * 0.85, r * 1.1, r * 0.85], fill: "#3b4052", radius: 2 })
  out.push(line(x - r * 0.5, hat - r * 0.2, x + r * 0.5, hat - r * 0.2, "#d9463f", Math.max(1.5, r * 0.14)))
}

function drawSpray(out, W, c) {
  for (const [big, alpha] of [[true, "ee"], [false, "66"]]) {
    let d = ""
    for (const p of W.spray) {
      if (p.r > 1.5 !== big) continue
      const k = Math.min(1, p.life * 2)
      d += `M${n(p.x)} ${n(p.y)}l${n(-p.vx * 0.028 * k - 0.5)} ${n(-p.vy * 0.028 * k)}`
    }
    if (d) out.push({ kind: "path", d, stroke: c.flake + alpha, strokeWidth: big ? 2.2 : 1.2, cap: "round" })
  }
}

// тонкие струи воздуха, бегущие за фронтом порыва
function drawStreaks(out, W, c, gust) {
  if (!gust) return
  let d = ""
  for (let i = 0; i < 14; i++) {
    const y = ((i * 0.618) % 1) * W.h
    const u = (gust.t * (0.55 + ((i * 0.37) % 1) * 0.3) - ((i * 0.53) % 1) * 0.9 + 0.9) % 1.4
    if (gustAt(gust, clamp(u, 0, 1)) < 0.08) continue
    const x = gust.dir > 0 ? u * W.w : (1 - u) * W.w
    const len = gust.dir * (60 + ((i * 0.29) % 1) * 110)
    d += `M${n(x)} ${n(y)}q${n(-len / 2)} ${n(-7 + (i % 3) * 5)} ${n(-len)} ${n((i % 2) * 4)}`
  }
  if (d) out.push({ kind: "path", d, stroke: c.flake + "33", strokeWidth: 1.2, cap: "round" })
}

module.exports = plugin.defineWindow((ctx) => {
  const changed = ctx.CreateSignal()
  const W = makeWorld()
  const app = ctx.GetService("App")
  const saved = ctx.GetService("Store").Value("config6", DEFAULTS)
  const copy = (v) => JSON.parse(JSON.stringify(v))
  const applyConfig = (v) => Object.assign(CFG, copy(DEFAULTS), copy(v || {}))
  applyConfig(saved.Get())
  const settings = () => Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, copy(CFG[k])]))
  const persist = () => saved.Set(settings())
  let mode = "session"
  let align = null // идёт подгонка уступа
  let flakes = []
  let time = 0
  let gust = null
  let sinceWind = 0
  let dir = 1

  const service = (name) => {
    try {
      return ctx.GetService(name)
    } catch {
      return null
    }
  }
  const panels = service("Layout")
  const composer = service("Composer")
  const sessions = service("Sessions")
  const ask = (fn, other) => {
    try {
      const v = fn()
      return v === undefined || v === null ? other : v
    } catch {
      return other
    }
  }
  let hidden = false // окно свёрнуто
  let seen = false // уступ уже хоть раз появлялся

  // Сессия ждёт ответа на вопрос или на разрешение: поверх поля стоит их панель
  const waiting = () =>
    ask(() => {
      const s = sessions && sessions.Routed()
      return !!s && (s.status === "waiting-question" || s.status === "waiting-permission")
    }, false)

  // Вложение (фото, файл, цитата) поднимает поле вверх на свою высоту,
  // которой плагин не знает: снег остался бы лежать поперёк вложения.
  // Счётчика вложений в API нет, есть только IsEmpty(): черновик не пуст
  // при пустом тексте — значит, внутри что-то вложено. Защёлка attached:
  // если фото приложили, а потом начали печатать, оно на месте, хотя текст не пуст
  let attached = false
  const hasAttachments = () => {
    if (!composer || typeof composer.IsEmpty !== "function") return false
    if (ask(() => composer.IsEmpty(), true)) attached = false
    else if (!ask(() => composer.Text(), "")) attached = true
    return attached
  }

  // Поле чата есть только на странице сессии и нового чата
  function ledgeRect(width, height) {
    const kind = app.Route().kind
    if (!CFG.ledge || (kind !== "session" && kind !== "draft")) return null
    // вместо поля может стоять запрос разрешения или вопрос.
    // Active() этого не видит: поле на экране формально есть.
    // Пока панель вопроса/разрешения открыта, уступ не держим:
    // снег с него осыпается вниз (crumble в layout) и не закрывает варианты ответа.
    // Вложенное фото/файл поднимает поле вверх — уступ прячем по той же причине
    if (!ask(() => composer.Active(), true) || waiting() || hasAttachments()) return null
    mode = kind
    const p = CFG[kind]
    let left = CFG.sidebar
    let right = width
    // открытая боковая панель сужает чат
    if (kind === "session" && ask(() => panels.RegionOpen(), false)) {
      const side = ask(() => panels.SideWidth(), 0)
      if (side > 0) right = width - side - 16
    }
    const w = Math.min(p.w, right - left - (right < width ? 24 : 48))
    if (w < 160) return null
    const x = clamp((left + right) / 2 + p.x - w / 2, 0, width - w)
    const grown = grownBy(textLines(ask(() => composer.Text(), ""), w - 28))
    // в сессии поле растёт вверх, на новом чате оно стоит по центру и раздаётся в обе стороны
    const y = kind === "session" ? height - 141 + p.y - grown : height * 0.254 + 157 + p.y - grown * 0.3
    return { x, w, y: clamp(y, 60, height - 30) }
  }

  function layout(width, height) {
    if (W.w !== width || W.h !== height) {
      for (const b of W.balls) b.y += height - (W.h || height)
      W.w = width
      W.h = height
    }
    setField(W.floor, 0, width, height, 3)
    const next = ledgeRect(width, height)
    const L = W.ledge
    if (!next) {
      if (!L.w) return
      // поле пропало из-под снега: всё сыплется вниз
      crumble(W, L)
      L.w = 0
      W.drag = null
      return
    }
    if (!L.w) {
      setField(L, next.x, next.w, next.y, seen ? 0 : 7)
      L.snow.fill(seen ? 0 : 7)
      seen = true
      return
    }
    const dx = next.x - L.x
    const dy = next.y - L.y
    const dw = next.w - L.w
    if (!dx && !dy && !dw) return
    // подгонка рамкой и мелкие сдвиги: снег едет вместе с полем
    const carry = align || (Math.abs(dx) <= 6 && Math.abs(dw) <= 12 && dy <= 8) // вверх поле поднимает снег с собой
    if (carry) {
      for (const b of W.balls)
        if (under(W, b.x, b.y) === L) {
          b.x += dx
          b.y += dy
        }
    } else {
      // поле съехало: снег остаётся в воздухе и осыпается, комья падают сами
      crumble(W, L)
    }
    setField(L, next.x, next.w, next.y, 0)
  }

  // свернули окно: когда вернутся, снег с поля осыплется
  function visibility(visible) {
    if (!visible) hidden = true
    else if (hidden) {
      hidden = false
      setTimeout(() => {
        if (W.ledge.w) crumble(W, W.ledge)
        for (const b of W.balls)
          if (!b.on) {
            b.vy = -90 - Math.random() * 90
            b.vx += (Math.random() - 0.5) * 120
          }
        changed.Fire()
      }, 250)
    }
  }
  ask(() => app.VisibilityChanged.Connect(visibility), null)

  function startWind() {
    if (gust) return
    gust = { t: 0, dir }
    dir = -dir
  }

  // По кнопке: сильный порыв, который сметает весь снег. Снеговики остаются.
  function sweepAll() {
    if (!CFG.enabled || (gust && gust.power)) return
    gust = { t: 0, dir, power: 6 }
    dir = -dir
    W.bits = []
    changed.Fire()
  }

  ctx.AddSlot({
    id: "sweep",
    at: "composer.toolbar",
    render: () => (CFG.enabled ? ui.iconButton({ key: "snow-sweep", icon: "snowflake", label: "Смести снег", variant: "ghost", onPress: sweepAll }) : null),
  })

  function stepWind(dt) {
    if (gust) {
      gust.t += dt
      if (gust.t >= CFG.windTime) {
        gust = null
        sinceWind = 0
      }
    } else {
      sinceWind += dt
      const average = (f) => f.snow.reduce((s, v) => s + v, 0) / Math.max(1, f.snow.length)
      const full = Math.max(average(W.floor), average(W.ledge)) >= CFG.windWhenAverage
      if (!W.drag && !align && (sinceWind >= CFG.windEvery || full) && CFG.wind) startWind()
    }
    blow(W, gust, dt)
  }

  const flake = (y) => {
    const near = Math.random()
    return { x: Math.random() * (W.w || 1), y, v: 18 + near * 34, p: Math.random() * TAU, near, r: 0.6 + near * near * 1.7, wind: 0 }
  }

  function stepFlakes(dt) {
    if (!W.w) return
    const want = Math.min(280, Math.round((W.w * W.h * CFG.flakes) / 10000))
    while (flakes.length < want) flakes.push(flake(Math.random() * W.h))
    flakes.length = want
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i]
      const s = gustAt(gust, f.x / W.w)
      f.wind = gust ? gust.dir * s * (260 + f.near * 420) : 0
      const target = under(W, f.x, f.y)
      f.y += (f.v + Math.sin(time * 9 + f.p) * s * 90) * dt
      f.x = (f.x + (Math.sin(time * 0.9 + f.p) * 12 + 4 + f.wind) * dt + W.w * 2) % W.w
      if (over(target, f.x) && f.y >= top(target, f.x)) flakes[i] = flake(-4)
    }
  }

  // Рамка подгонки: середину тянуть — двигать, края тянуть — менять ширину
  function alignZones() {
    const L = W.ledge
    const zone = (key, x, w, apply) =>
      ui.canvas({
        key,
        w,
        h: 44,
        pin: { left: x, top: L.y - 22 },
        cursor: key === "move" ? "move" : "ew-resize",
        shapes: [{ kind: "rect", rect: [0, 0, w, 44], fill: key === "move" ? "#4da3ff33" : "#4da3ffcc", radius: 6 }, line(0, 22, w, 22, "#4da3ff", 2)],
        onPointerDown: (e) => (align = { key, x: x + e.x, y: L.y - 22 + e.y, left: x, top: L.y - 22, x0: L.x, w0: L.w, place: { ...CFG[mode] } }),
        onPointerMove: (e) => {
          if (!align || !align.key || (e.buttons !== undefined && !(e.buttons & 1))) return
          const p = CFG[mode]
          const dx = align.left + e.x - align.x
          const dy = align.top + e.y - align.y
          if (align.key === "move") {
            p.x = align.place.x + dx
            p.y = align.place.y + dy
          } else p.w = clamp(align.place.w + (align.key === "right" ? 1 : -1) * dx * 2, 200, W.w - 32)
          layout(W.w, W.h)
          changed.Fire()
        },
        onPointerUp: () => (align = {}),
      })
    // во время перетаскивания зоны стоят на месте, чтобы координаты не прыгали
    const at = align && align.key ? { x: align.x0 ?? L.x, w: align.w0 ?? L.w } : { x: L.x, w: L.w }
    return [zone("move", at.x + 24, at.w - 48), zone("left", at.x - 8, 32), zone("right", at.x + at.w - 24, 32)]
  }

  function scene(c) {
    /** @type {any[]} */
    const out = []
    for (const [from, to, alpha] of [[0, 0.45, "55"], [0.45, 0.8, "99"], [0.8, 1.01, "dd"]]) {
      const group = flakes.filter((f) => f.near >= from && f.near < to)
      const d = group.filter((f) => Math.abs(f.wind) < 70).map((f) => dotPath(f.x, f.y, f.r)).join("")
      if (d) out.push({ kind: "path", d, fill: c.flake + alpha })
      const lines = group.filter((f) => Math.abs(f.wind) >= 70).map((f) => `M${n(f.x)} ${n(f.y)}l${n(-f.wind * 0.035)} ${n(-f.v * 0.02)}`).join("")
      if (lines) out.push({ kind: "path", d: lines, stroke: c.flake + alpha, strokeWidth: n(0.8 + Number(to)), cap: "round" })
    }
    drawStreaks(out, W, c, gust)
    drawField(out, W.floor, c)
    drawField(out, W.ledge, c)
    for (const b of W.balls) drawBall(out, b, c)
    for (const b of W.balls) drawFace(out, W, b, time)
    drawSpray(out, W, c)
    if (W.bits.length) out.push({ kind: "path", d: W.bits.map((p) => dotPath(p.x, p.y, p.r)).join(""), fill: c.snow })
    return out
  }

  ctx.AddSlot({
    id: "sky",
    at: "window.overlay",
    render: (view, props) => {
      if (!CFG.enabled) return null
      layout(props.width || 1280, props.height || 800)
      return view.Memo("sky", `${changed.Version()}:${view.dark}:${W.w}x${W.h}:${app.Route().kind}`, () => {
        /** @type {{w: "full", h: "full"}} */
        const full = { w: "full", h: "full" }
        const zones = align
          ? alignZones()
          : hitZones(W).map((z) =>
              ui.canvas({
                key: z.key,
                w: z.w,
                h: z.h,
                pin: { left: z.x, top: z.y },
                cursor: z.ball ? (W.drag ? "grabbing" : "grab") : "default",
                onPointerDown: (e) => {
                  pointerDown(W, z, e)
                  changed.Fire()
                },
                onPointerMove: (e) => {
                  if (W.drag && e.buttons !== undefined && !(e.buttons & 1)) release(W)
                  if (W.drag) pointerDrag(W, z, e)
                  else pointerHover(W, z, e)
                },
                onPointerUp: () => release(W),
              }),
            )
        return ui.col({ key: "sky", ...full }, [
          ui.canvas({ key: "art", ...full, pin: { left: 0, top: 0 }, shapes: scene(palette(view.dark)) }),
          ...zones,
        ])
      })
    },
  })

  // ───── Страница настроек ─────
  const SWITCHES = [
    ["enabled", "Снег", "Весь эффект целиком"],
    ["ledge", "Снег на поле чата", "Уступ на новом чате и в сессии"],
    ["wind", "Порывы ветра", "Периодически сдувают снег"],
    ["shatter", "Комки разбиваются", "От сильного броска"],
    ["outfit", "Шляпа и шарф", "Наряд снеговика"],
  ]
  const SLIDERS = [
    ["flakes", "Снегопад", "Сколько снежинок", 0.2, 2.5, 0.1],
    ["pileRate", "Скорость сугробов", "Как быстро копится снег", 0, 3, 0.1],
    ["maxDepth", "Высота сугробов", "Предел в пикселях", 16, 120, 4],
    ["windEvery", "Ветер: пауза", "Секунд между порывами", 10, 180, 5],
    ["breakSpeed", "Прочность комков", "Чем больше, тем сильнее надо бросить", 300, 1600, 50],
    ["sidebar", "Ширина левой панели", "0, если панели нет", 0, 420, 4],
    ["session.x", "Сессия: уступ вбок", "Сдвиг по горизонтали", -400, 400, 2],
    ["session.y", "Сессия: уступ по высоте", "Меньше значит выше", -400, 120, 2],
    ["session.w", "Сессия: ширина уступа", "Под ширину поля", 320, 1200, 8],
    ["draft.x", "Новый чат: уступ вбок", "Сдвиг по горизонтали", -400, 400, 2],
    ["draft.y", "Новый чат: уступ по высоте", "Меньше значит выше", -400, 400, 2],
    ["draft.w", "Новый чат: ширина уступа", "Под ширину поля", 320, 1200, 8],
  ]
  const read = (path) => path.split(".").reduce((o, k) => o[k], CFG)
  function write(path, value) {
    const keys = path.split(".")
    const last = keys.pop()
    keys.reduce((o, k) => o[k], CFG)[last] = value
    changed.Fire()
  }

  ctx.AddSettingsPage({
    id: "snow-day",
    title: "Снег",
    description: "Снегопад, снеговики и ветер",
    entries: [...SWITCHES, ...SLIDERS].map(([id, title, description]) => ({ id, title, description })),
    render: () => {
      saved.Version()
      return ui.col({ gap: 4 }, [
        ...SWITCHES.map(([id, title, description]) =>
          ui.settingsRow(
            { key: id, id, title, description },
            ui.switch({
              key: `${id}-switch`,
              checked: !!CFG[id],
              onChange: (e) => {
                write(id, e.checked ?? !CFG[id])
                persist()
              },
            }),
          ),
        ),
        ...SLIDERS.map(([id, title, description, min, max, step]) =>
          ui.settingsRow(
            { key: id, id, title, description: `${description}: ${Math.round(read(id) * 10) / 10}` },
            ui.slider({
              key: `${id}-slider`,
              w: 220,
              value: read(id),
              min,
              max,
              step,
              onChange: (e) => {
                if (typeof e.numberValue === "number") write(id, e.numberValue)
                if (e.committed !== false) persist()
              },
            }),
          ),
        ),
        ui.button({
          key: "reset",
          text: "Вернуть настройки по умолчанию",
          onPress: () => {
            applyConfig(DEFAULTS)
            persist()
            changed.Fire()
          },
        }),
      ])
    },
  })

  const command = (id, title, slash, run) =>
    ctx.AddCommand({
      id,
      title,
      group: "Снег",
      slash: { name: slash },
      run: () => {
        run()
        changed.Fire()
      },
    })

  command("toggle", "Снег: включить или выключить", "snow", () => {
    CFG.enabled = !CFG.enabled
    persist()
  })
  command("wind", "Снег: порыв ветра", "wind", startWind)
  command("sweep", "Снег: смести весь снег", "sweep", sweepAll)
  command("align", "Снег: подогнать под поле чата", "snow-align", () => {
    if (align) {
      align = null
      persist()
    } else if (W.ledge.w) {
      align = {}
      W.drag = null
    }
  })
  command("snowman", "Снег: поставить снеговика на поле чата", "snowman", () => {
    const f = W.ledge.w ? W.ledge : W.floor
    if (W.balls.length > CFG.maxBalls - 3) return
    const x = f.x + 60 + Math.random() * Math.max(1, f.w - 120)
    const base = newBall(x, top(f, x) - 21, 24)
    const body = newBall(x, base.y - 36, 17)
    const head = newBall(x, body.y - 26, 13)
    body.on = base
    head.on = body
    W.balls.push(base, body, head)
  })
  command("clear", "Снег: убрать всё вместе со снеговиками", "snow-clear", () => {
    for (const f of [W.floor, W.ledge]) f.snow.fill(0)
    W.balls = []
    W.bits = []
    W.spray = []
    W.drag = null
  })

  let before = Date.now()
  setInterval(() => {
    const now = Date.now()
    const dt = Math.min(0.05, (now - before) / 1000)
    before = now
    if (!CFG.enabled) return
    time += dt
    if (W.w) layout(W.w, W.h)
    if (!W.ledge.w) align = null
    stepWind(dt)
    stepFlakes(dt)
    stepWorld(W, dt)
    changed.Fire()
  }, 33)
})
