// Films the real station, scene by scene, each for as long as its narration lasts.
// Usage: node record.cjs <path to ffmpeg> [base url] [only,these,scenes]
// Needs puppeteer-core on the module path (NODE_PATH) and Microsoft Edge.
const puppeteer = require('puppeteer-core')
const fs = require('fs')
const path = require('path')

const [ffmpegPath, BASE = 'http://localhost:5199/', only = ''] = process.argv.slice(2)
const scenes = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(__dirname, 'scenes.json'), 'utf8')).map((s) => [s.name, s.length]))
fs.mkdirSync(path.join(__dirname, 'clips'), { recursive: true })
const want = (name) => !only || only.split(',').includes(name)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: 'new',
    args: ['--hide-scrollbars', '--force-color-profile=srgb'],
  })
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1.5 })
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }])
  // The first-visit guide is hidden and nothing happens by itself, so the film shows the station as an operator has it.
  await page.evaluateOnNewDocument(() => localStorage.setItem('iris.settings', JSON.stringify({ autoEvents: false, guideHidden: true })))

  const go = async (hash, wait = 900) => { await page.evaluate((h) => (location.hash = h), hash); await pause(wait) }
  const click = (label, scope = 'body') => page.evaluate((label, scope) => {
    const b = [...document.querySelectorAll(scope + ' button')].find((x) => x.innerText.trim().startsWith(label))
    if (b) b.click()
    return !!b
  }, label, scope)
  const stopped = () => page.evaluate(() => [...document.querySelectorAll('.belts__row .state, .screen__head .state')].some((s) => s.innerText.includes('STOPPED')))
  /** Scrolls the main area smoothly so the chosen element sits near the top. */
  const glide = (selector, ms, offset = 24) => page.evaluate(async (selector, ms, offset) => {
    const main = document.querySelector('.main')
    const el = typeof selector === 'number' ? null : document.querySelector(selector)
    const target = el ? main.scrollTop + el.getBoundingClientRect().top - main.getBoundingClientRect().top - offset : Number(selector) || 0
    const from = main.scrollTop
    const start = performance.now()
    await new Promise((done) => {
      const step = (now) => {
        const p = Math.min(1, (now - start) / ms)
        const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2
        main.scrollTop = from + (target - from) * eased
        if (p < 1) requestAnimationFrame(step); else done()
      }
      requestAnimationFrame(step)
    })
  }, selector, ms, offset)

  async function film(name, actions) {
    const recorder = await page.screencast({ path: path.join(__dirname, 'clips', `${name}.webm`), ffmpegPath })
    const started = Date.now()
    await actions()
    const left = scenes[name] * 1000 - (Date.now() - started)
    if (left > 0) await pause(left)
    await recorder.stop()
    console.log('filmed', name, ((Date.now() - started) / 1000).toFixed(1), 's')
  }

  await page.goto(BASE, { waitUntil: 'load' })
  await page.waitForSelector('.signin__card')
  await pause(1200)
  if (want('hero')) await film('hero', async () => {
    await pause(2600)
    await page.type('.signin__card .input', 'N. Banda', { delay: 150 })
  })
  else await page.type('.signin__card .input', 'N. Banda')
  await page.click('.signin__go')
  await page.waitForFunction(() => document.querySelectorAll('.state--run').length === 3, { timeout: 120000 })
  await pause(5000)

  if (want('overview')) await film('overview', async () => {
    await pause(7600)
    await go('#/belt/CV-204', 0)
  })

  await go('#/')
  await page.select('.demo__field:nth-of-type(1) select', 'CV-101')
  await page.select('.demo__field:nth-of-type(2) select', 'tear')
  await pause(600)
  if (want('tear')) await film('tear', async () => {
    await pause(900)
    await click('Replay a damage event', '.demo')
  })
  else await click('Replay a damage event', '.demo')
  for (let i = 0; i < 60 && !(await stopped()); i++) await pause(500)
  console.log('belt stopped:', await stopped())

  await go('#/belt/CV-101', 1500)
  if (want('trip')) await film('trip', async () => {
    await pause(5200)
    await click('Acknowledge', '.trip__steps')
    await pause(1100)
    await page.type('.trip__steps textarea', 'Tear 1.2 m at centre, clamped and patched', { delay: 55 })
    await pause(1200)
    await click('Reset trip', '.trip__steps')
  })
  else { await click('Acknowledge', '.trip__steps'); await pause(300); await page.type('.trip__steps textarea', 'Tear 1.2 m at centre, clamped and patched'); await click('Reset trip', '.trip__steps') }

  await go('#/')
  await page.select('.demo__field:nth-of-type(1) select', 'CV-204')
  await pause(500)
  if (want('blind')) await film('blind', async () => {
    await pause(500)
    await page.evaluate(() => [...document.querySelectorAll('.demo .choice')].find((l) => l.innerText.includes('Cover the camera')).querySelector('input').click())
  })
  await page.evaluate(() => { const box = [...document.querySelectorAll('.demo .choice')].find((l) => l.innerText.includes('Cover the camera')).querySelector('input'); if (box.checked) box.click() })

  await go('#/test', 1500)
  await page.waitForSelector('.test__sample')
  if (want('test')) await film('test', async () => {
    await pause(1800)
    await page.evaluate(() => document.querySelectorAll('.test__sample')[1].click())
    await page.waitForSelector('.test__verdict', { timeout: 30000 })
    await pause(500)
    await glide('.test__result', 1400)
  })

  await go('#/about', 1200)
  await page.waitForSelector('.measured')
  if (want('honest')) await film('honest', async () => {
    await pause(2500)
    await glide('.measured', 2600, 150)
  })

  await go('#/', 1500)
  if (want('close')) await film('close', async () => {})
  await browser.close()
  console.log('done')
})().catch((e) => { console.error('RECORD FAILED', e); process.exit(1) })
