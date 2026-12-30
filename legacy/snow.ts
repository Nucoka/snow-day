// Снегопад для OpenCode (TUI-плагин).
// Подключение: ~/.config/opencode/tui.json -> { "plugin": ["./plugins/snow.ts"] }
import { RGBA } from "@opentui/core"

// ───── Настройки ─────
const CFG = {
  fps: 15,
  flakesPerColumn: 0.5, // снежинок в секунду на колонку
  maxHeight: 40, // предел сугроба в 1/8 строки (40 = 5 строк)
  plowEvery: 30, // секунд
  plowWhenAverage: 16, // или когда в среднем столько (16 = 2 строки)
  plowSpeed: 28, // колонок в секунду
}

const clear = RGBA.fromInts(0, 0, 0, 0)
const WHITE = RGBA.fromInts(232, 232, 236)
const SHADE = RGBA.fromInts(185, 195, 215)
const DARK = RGBA.fromInts(40, 40, 46)
const CARROT = RGBA.fromInts(232, 120, 60)
const WOOD = RGBA.fromInts(150, 110, 75)
const YELLOW = RGBA.fromInts(245, 180, 40)
const STEEL = RGBA.fromInts(140, 150, 165)

const BLOCKS = [" ", "▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"]

// Комки по размерам: 0 — комочек, 1 — голова, 2 — туловище, 3 — основание
const BALLS = [
  ["▗█▖"],
  ["▗███▖", "▝███▘"],
  ["▗█████▖", "███████", "▝█████▘"],
  ["▗▄█████▄▖", "█████████", "▝▀█████▀▘"],
]
const MASS = [0, 14, 45, 100] // сколько снега нужно для каждого размера

const PLOW = ["   ▗▄▄▖     ", " ▄▄▐█▀▀▌▄▄ ▐", "▐██████████▌█", " (●)    (●)▟█"]
const PLOW_W = 13

type Ball = { x: number; y: number; mass: number; on?: Ball }
type Flake = { x: number; y: number; vy: number; phase: number; char: string }

const level = (b: Ball) => (b.mass >= MASS[3]! ? 3 : b.mass >= MASS[2]! ? 2 : b.mass >= MASS[1]! ? 1 : 0)
const sprite = (b: Ball) => BALLS[level(b)]!
const bw = (b: Ball) => sprite(b)[0]!.length
const bh = (b: Ball) => sprite(b).length
const left = (b: Ball) => Math.round(b.x - (bw(b) - 1) / 2)

const tui = async (api: any) => {
  const renderer: any = api.renderer
  let W = renderer.width as number
  let H = renderer.height as number
  let heights = new Array<number>(W).fill(0)
  let flakes: Flake[] = []
  let balls: Ball[] = []
  let table = { x: 0, w: 0, top: 0 } // поле ввода чата
  let held: Ball | undefined
  let shoveling = false
  let last = { x: -1, y: -1 }
  let plow: { x: number } | undefined
  let sincePlow = 0
  let spawn = 0
  let time = 0
  let enabled = true

  // Нижняя граница для колонки: крышка поля ввода или низ экрана
  const floor = (x: number) => (table.w && x >= table.x && x < table.x + table.w ? table.top : H)
  // Первая строка, занятая сугробом
  const surface = (x: number) => floor(x) - Math.ceil((heights[x] ?? 0) / 8)
  const inside = (x: number) => x >= 0 && x < W

  function findTable() {
    if (api.ui.dialog.open) return
    const editor = renderer.currentFocusedEditor
    if (!editor || editor.isDestroyed) {
      if (api.route.current.name !== "session") table = { x: 0, w: 0, top: H }
      return
    }
    const box = editor.parent ?? editor
    const top = editor.y - 1
    if (top > 2 && top <= H) table = { x: box.x - 1, w: box.width + 1, top }
  }

  function resize() {
    if (renderer.width === W && renderer.height === H) return
    W = renderer.width
    H = renderer.height
    heights = Array.from({ length: W }, (_, i) => heights[i] ?? 0)
    balls = balls.filter((b) => b.x < W)
    flakes = []
  }

  function addSnow(x: number, amount: number) {
    if (inside(x)) heights[x] = Math.min(CFG.maxHeight, heights[x]! + amount)
  }

  // Осыпание: крутые склоны сползают вбок (но не через край стола)
  function relax() {
    const odd = Math.random() < 0.5
    for (let i = 0; i < W - 1; i++) {
      const x = odd ? i : W - 2 - i
      if (floor(x) !== floor(x + 1)) continue
      const d = heights[x]! - heights[x + 1]!
      if (Math.abs(d) <= 3) continue
      const move = Math.sign(d) * Math.ceil((Math.abs(d) - 3) / 2)
      heights[x]! -= move
      heights[x + 1]! += move
    }
  }

  // Где должен лежать ком: на коме побольше или на снегу
  function restOf(b: Ball): { y: number; on?: Ball } {
    const support = balls
      .filter((o) => o !== b && o !== held && level(o) >= level(b) && level(o) > 0 && Math.abs(o.x - b.x) <= bw(o) / 2)
      .filter((o) => o.on !== b && !balls.some((c) => c !== b && c.on === o))
      .sort((a, c) => a.y - c.y)[0]
    if (support) return { y: support.y - bh(b), on: support }
    const x = Math.max(0, Math.min(W - 1, Math.round(b.x)))
    return { y: surface(x) - bh(b) }
  }

  function step(dt: number) {
    time += dt
    resize()
    findTable()

    spawn += dt * W * CFG.flakesPerColumn
    while (spawn >= 1) {
      spawn -= 1
      flakes.push({
        x: Math.random() * W,
        y: 0,
        vy: 3 + Math.random() * 4,
        phase: Math.random() * 6.28,
        char: "··•*∙"[Math.floor(Math.random() * 5)]!,
      })
    }
    flakes = flakes.filter((f) => {
      f.y += f.vy * dt
      f.x = (f.x + Math.sin(time * 1.5 + f.phase) * 1.5 * dt + W) % W
      const x = Math.floor(f.x)
      if (f.y < surface(x)) return true
      addSnow(x, 1)
      return false
    })
    relax()

    // Комки падают и складываются в снеговика
    for (const b of [...balls].sort((a, c) => c.y - a.y)) {
      if (b === held) continue
      const rest = restOf(b)
      if (b.y < rest.y) b.y = Math.min(rest.y, b.y + 20 * dt)
      else b.y = rest.y
      b.on = b.y === rest.y ? rest.on : undefined
      if (b.on) b.x = b.on.x
    }

    // Снегоуборочная машина
    if (!plow) {
      sincePlow += dt
      const average = heights.reduce((s, h) => s + h, 0) / Math.max(1, W)
      if (sincePlow >= CFG.plowEvery || average >= CFG.plowWhenAverage) plow = { x: -PLOW_W }
    } else {
      plow.x += CFG.plowSpeed * dt
      const blade = Math.floor(plow.x) + PLOW_W
      for (let x = Math.max(0, Math.floor(plow.x)); x <= Math.min(W - 1, blade); x++) heights[x] = 0
      if (plow.x > W) {
        plow = undefined
        sincePlow = 0
      }
    }
  }

  // ───── Отрисовка поверх готового кадра ─────
  function draw(buffer: any) {
    if (!enabled || api.ui.dialog.open) return
    const chars: Uint32Array = buffer.buffers.char
    const put = (x: number, y: number, ch: string, fg: RGBA, bg: RGBA = clear) => {
      if (x >= 0 && x < buffer.width && y >= 0 && y < buffer.height) buffer.setCellWithAlphaBlending(x, y, ch, fg, bg)
    }

    for (const f of flakes) {
      const x = Math.floor(f.x)
      const y = Math.floor(f.y)
      const code = chars[y * buffer.width + x]
      if (code === 32 || code === 0) put(x, y, f.char, WHITE) // не закрываем текст
    }

    for (let x = 0; x < W; x++) {
      let rest = Math.floor(heights[x]!)
      for (let y = floor(x) - 1; rest > 0 && y >= 0; y--, rest -= 8) put(x, y, BLOCKS[Math.min(8, rest)]!, WHITE)
    }

    for (const b of balls) {
      const x0 = left(b)
      const y0 = Math.round(b.y)
      sprite(b).forEach((row, dy) =>
        [...row].forEach((ch, dx) => put(x0 + dx, y0 + dy, ch, dy === bh(b) - 1 && bh(b) > 1 ? SHADE : WHITE)),
      )
    }

    // Лицо, пуговицы и руки у собранного снеговика
    for (const head of balls) {
      const body = head.on
      if (!body?.on || level(head) === 0) continue
      const cx = Math.round(head.x)
      const hy = Math.round(head.y)
      put(cx - 1, hy, "•", DARK, WHITE)
      put(cx + 1, hy, "•", DARK, WHITE)
      put(cx, hy + 1, "▶", CARROT, WHITE)
      const by = Math.round(body.y)
      put(cx, by, "•", DARK, WHITE)
      put(cx, by + 1, "•", DARK, WHITE)
      const l = left(body)
      const r = l + bw(body) - 1
      put(l - 1, by + 1, "─", WOOD)
      put(l - 2, by, "╲", WOOD)
      put(r + 1, by + 1, "─", WOOD)
      put(r + 2, by, "╱", WOOD)
    }

    if (plow) {
      const x0 = Math.floor(plow.x)
      const ground = floor(Math.max(0, Math.min(W - 1, x0 + 6)))
      PLOW.forEach((row, dy) =>
        [...row].forEach((ch, dx) => {
          if (ch === " ") return
          const color = dy === 3 && dx < 11 ? STEEL : dx >= 11 ? STEEL : YELLOW
          put(x0 + dx, ground - PLOW.length + dy, ch, color)
        }),
      )
      put(x0 + 4, ground - PLOW.length - 1, Math.floor(time * 6) % 2 ? "●" : "○", CARROT) // мигалка
      for (let i = 0; i < 4; i++)
        put(x0 + PLOW_W + Math.floor(Math.random() * 4), ground - 1 - Math.floor(Math.random() * 4), "∙", WHITE)
    }
  }

  // ───── Мышь ─────
  const ballAt = (x: number, y: number) =>
    [...balls].reverse().find((b) => x >= left(b) && x < left(b) + bw(b) && y >= Math.round(b.y) && y < Math.round(b.y) + bh(b))

  const onSnow = (x: number, y: number) => inside(x) && heights[x]! > 0 && y >= surface(x) && y < floor(x)

  // Курсор расталкивает снег в сторону движения
  function push(x: number, y: number, dx: number) {
    for (let c = x - 1; c <= x + 1; c++) {
      if (!inside(c) || y < surface(c) || y >= floor(c)) continue
      const keep = Math.max(0, (floor(c) - y - 1) * 8)
      const amount = heights[c]! - keep
      if (amount <= 0) continue
      heights[c] = keep
      const dir = dx !== 0 ? Math.sign(dx) : c < x ? -1 : c > x ? 1 : Math.random() < 0.5 ? -1 : 1
      addSnow(x + dir * 2, Math.ceil(amount * 0.6))
      addSnow(x + dir * 3, Math.floor(amount * 0.4))
    }
  }

  // Катим ком: собирает снег под собой и растёт
  function roll(b: Ball, x: number, y: number) {
    const nx = Math.max(1, Math.min(W - 2, x))
    const moved = Math.abs(nx - b.x)
    const onGround = y >= surface(nx) - 3 // выше — ком поднят в воздух
    b.x = nx
    b.on = undefined
    if (!onGround) {
      b.y = y - Math.floor(bh(b) / 2)
      return
    }
    if (moved > 0) {
      let taken = 0
      for (let c = left(b); c < left(b) + bw(b); c++) {
        if (!inside(c)) continue
        const bite = Math.min(heights[c]!, 2)
        heights[c]! -= bite
        taken += bite
      }
      b.mass = Math.min(160, b.mass + moved * 0.6 + taken * 0.15)
    }
    b.y = surface(nx) - bh(b)
  }

  // Возвращает true, если событие «съедено» снегом и не должно идти в интерфейс
  function mouse(e: any): boolean {
    if (!enabled || api.ui.dialog.open) return false
    const x = e.x
    const y = e.y - (renderer.renderOffset ?? 0)
    const dx = last.x < 0 ? 0 : x - last.x
    last = { x, y }

    if (e.type === "down" && e.button === 0) {
      held = ballAt(x, y)
      if (held) return true
      if (onSnow(x, y)) {
        shoveling = true
        return true
      }
    }
    if (e.type === "drag" && shoveling) {
      // потянули по сугробу — начинаем лепить новый ком
      if (!held && dx !== 0 && inside(x) && balls.length < 12) {
        held = { x, y: surface(x) - 1, mass: 2 }
        balls.push(held)
      }
    }
    if (e.type === "drag" && held) {
      roll(held, x, y)
      return true
    }
    if (e.type === "up" || e.type === "drag-end") {
      const mine = !!held || shoveling
      held = undefined
      shoveling = false
      return mine
    }
    if (e.type === "move") {
      held = undefined
      shoveling = false
      push(x, y, dx)
    }
    return false
  }

  const original = renderer.processSingleMouseEvent
  renderer.processSingleMouseEvent = function (this: any, e: any) {
    let used = false
    try {
      used = mouse(e)
    } catch {}
    if (used) {
      renderer.requestRender()
      return true
    }
    return original.call(this, e)
  }

  renderer.addPostProcessFn(draw)

  let before = Date.now()
  const timer = setInterval(() => {
    const now = Date.now()
    const dt = Math.min(0.2, (now - before) / 1000)
    before = now
    if (!enabled) return
    step(dt)
    renderer.requestRender()
  }, 1000 / CFG.fps)

  const command = (name: string, title: string, slashName: string, run: () => void) => ({
    name,
    title,
    slashName,
    category: "Снег",
    namespace: "palette",
    run: () => {
      run()
      api.ui.dialog.clear()
      renderer.requestRender()
    },
  })

  const unregister = api.keymap.registerLayer({
    commands: [
      command("snow.toggle", "Снег: включить/выключить", "snow", () => (enabled = !enabled)),
      command("snow.plow", "Снег: вызвать снегоуборщик", "plow", () => (plow ??= { x: -PLOW_W })),
      command("snow.reset", "Снег: убрать всё, включая снеговиков", "snow-clear", () => {
        heights.fill(0)
        balls = []
        flakes = []
      }),
    ],
    bindings: [],
  })

  api.lifecycle.onDispose(() => {
    clearInterval(timer)
    unregister?.()
    renderer.removePostProcessFn(draw)
    renderer.processSingleMouseEvent = original
    renderer.requestRender()
  })
}

export default { id: "snow-day", tui }
