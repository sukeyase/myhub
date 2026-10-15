import { poseAt } from './motion.mjs'
import { createSceneClock, PHASE_LABELS, SCENE_ASSETS } from './scene-time.mjs'
const $ = id => document.getElementById(id)
const media = matchMedia('(prefers-reduced-motion: reduce)')
const sceneClock = createSceneClock({ onPhase(phase, mode) {
  document.documentElement.dataset.phase = phase
  $('scenery').style.backgroundImage = `url("${SCENE_ASSETS[phase]}")`
  const text = `${mode === 'auto' ? '本机时间自动' : '手动固定'} · ${PHASE_LABELS[phase]}（固定时段，非当地日出日落）`
  if ($('time-status').value !== text) $('time-status').value = text
} })
let paused = false, ready = false, frame = null, elapsed = 0, previous = null
const pointer = { x: 0, y: 0 }, target = { x: 0, y: 0 }
function paint(p) {
  $('body').style.transform = `scaleY(${p.bodyScale})`
  $('head').style.transform = `translateY(${p.headY / 1536 * 100}%) rotate(${p.headAngle}deg) scaleX(${p.headScale})`
  $('character').style.transform = `translate(${p.planeX}px,${p.planeY}px)`
  $('foreground').style.transform = `translate(${p.foregroundX}px,${p.foregroundY}px)`
  $('light').style.opacity = p.light
}
function tick(now) {
  if (previous !== null) elapsed += Math.min((now - previous) / 1000, .05)
  previous = now
  pointer.x += (target.x - pointer.x) * .035
  pointer.y += (target.y - pointer.y) * .035
  paint(poseAt(elapsed, pointer))
  frame = requestAnimationFrame(tick)
}
function sync() {
  sceneClock.refresh()
  if (frame !== null) cancelAnimationFrame(frame)
  frame = null; previous = null
  const active = ready && !paused && !media.matches && !document.hidden
  $('status').value = !ready ? '静态回退：图层尚未就绪' : media.matches ? '系统减少动态效果：静止显示' : document.hidden ? '页面不可见：已暂停' : paused ? '已暂停' : '独立分层已启用 · 轻呼吸 / 头部轻摆 / 视差'
  $('toggle').textContent = paused ? '继续动作' : '暂停动作'
  $('toggle').setAttribute('aria-pressed', String(paused))
  if (active) frame = requestAnimationFrame(tick)
  else paint(poseAt(0, pointer, false))
}
document.addEventListener('pointermove', event => {
  target.x = event.clientX / innerWidth * 2 - 1
  target.y = event.clientY / innerHeight * 2 - 1
}, { passive: true })
document.addEventListener('pointerleave', () => { target.x = target.y = 0 })
document.addEventListener('visibilitychange', sync)
media.addEventListener('change', sync)
window.addEventListener('focus', () => sceneClock.refresh())
window.addEventListener('pageshow', () => { sceneClock.start(); sync() })
window.addEventListener('pagehide', () => {
  sceneClock.stop()
  if (frame !== null) cancelAnimationFrame(frame)
  frame = null; previous = null
})
$('scene-time').addEventListener('change', event => sceneClock.setOverride(event.target.value))
$('toggle').addEventListener('click', () => { paused = !paused; sync() })
$('layers').addEventListener('click', () => {
  const inspect = $('scene').classList.toggle('inspect')
  $('layers').setAttribute('aria-pressed', String(inspect))
  $('layers').textContent = inspect ? '合回图层' : '查看拆层'
})
Promise.all([...$('rig').querySelectorAll('img')].map(img => img.decode())).then(() => {
  ready = true; $('scene').classList.add('ready'); sync()
}).catch(() => sync())
sceneClock.start()
sync()
