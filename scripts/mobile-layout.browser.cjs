'use strict';
// Native Chromium checks run only in the existing unprivileged PR build job.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const PHONE_WIDTH = 600;
const HELP = "#helpButton", LANGUAGE = "#languageButton", CLOSE = "#closeHelpButton";
const artifacts = path.resolve('test-results/mobile-layout');

function isPhone(width, height) { return width <= PHONE_WIDTH; }
async function checkActions(page, width, height, label) {
  const nav = page.locator('#mobileNav');
  assert.equal(await nav.locator('button').count(), 4, label + ': functional actions retained');
  assert.equal(await nav.isVisible(), isPhone(width, height), label + ': functional bar breakpoint');
  if (isPhone(width, height)) {
    const box = await nav.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1 && box.y >= 0 && box.y + box.height <= height + 1, label + ': action bar stays inside viewport');
  }
}
async function exerciseActions(page, width, height, label) {
  if (isPhone(width, height)) {
    await page.locator('#mobileNav [data-page-key="roster"]').click();
    assert.equal(await page.locator('#mobileNav [data-page-key="roster"]').getAttribute('aria-current'), 'page');
    await page.locator('#mobileNav [data-page-key="reception"]').click();
  }
  await checkActions(page, width, height, label);
}

// Check rendered geometry, including clipping by an ancestor (isVisible alone misses it).
async function auditHeader(page, label) {
  assert.equal(await page.locator('header #versionBadge').count(), 0, label + ': no version in header');
  const badge = page.locator('header #brandName');
  assert.equal(await badge.textContent(), (await page.locator('html').getAttribute('lang')) === 'ja' ? require('../app.config.json').nameJa : require('../app.config.json').name, label + ': complete app name');
  assert.equal(await badge.isVisible(), true, label + ': brand name visible');
  const clipped = await badge.evaluate(el => {
    const r = el.getBoundingClientRect(), problems = [];
    if (r.width <= 0 || r.height <= 0 || r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) problems.push('outside viewport');
    if (el.scrollWidth > el.clientWidth + 1) problems.push('version text clipped');
    for (let p = el.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p), b = p.getBoundingClientRect();
      if (/hidden|clip|auto|scroll/.test(s.overflowX) && (r.left < b.left - 1 || r.right > b.right + 1)) problems.push('ancestor clips x: ' + p.className);
      if (/hidden|clip|auto|scroll/.test(s.overflowY) && (r.top < b.top - 1 || r.bottom > b.bottom + 1)) problems.push('ancestor clips y: ' + p.className);
    }
    return problems;
  });
  assert.deepEqual(clipped, [], label + ': complete header title remains readable');
  const help = page.locator('#helpButton svg');
  assert.equal(await help.isVisible(), true, label + ': Help icon visible');
  assert.ok(await help.evaluate(svg => {
    const paths = [...svg.querySelectorAll('path')], shape = paths.map(p => p.getAttribute('d')).join(' ');
    return /[aAcC]/.test(shape) && paths.some(p => /[hH]\.01/.test(p.getAttribute('d')) && getComputedStyle(p).strokeLinecap === 'round') && svg.getBBox().width > 0;
  }), label + ': question-mark curve and painted dot, not information icon');
  const shield = page.locator('.local-badge svg');
  if (await shield.count()) {
    assert.ok(await shield.evaluate(svg => [...svg.querySelectorAll('path')].some(p => /^M12 3 5 6/.test(p.getAttribute('d')))), label + ': local-processing shield');
  }
}

// Exercise the production UI, rather than injecting a pre-populated store.
async function checkFirstSession(page, language, width, label) {
  const badge = page.locator('#localBadge');
  await page.locator('#clearSampleButton').click(); await page.locator('#appConfirmCancel').click();
  assert.ok(await page.locator('#sampleDataBanner').isVisible(), label + ': cancelled sample removal');
  await page.locator('#clearSampleButton').click(); await page.locator('#appConfirmOk').click();
  assert.equal(await page.locator('#sampleDataBanner').isVisible(), false);
  await page.locator('#startSessionButton').click(); await page.locator('#cancelMemberDialog').click();
  const picker = page.waitForEvent('filechooser');
  await page.locator('#rosterShortcut').click();
  await (await picker).setFiles({name:'synthetic.csv',mimeType:'text/csv',buffer:Buffer.from('name,id,group,note\nDesk Test,DESK-001,Demo,')});
  await page.locator('#confirmCsvImportButton').click();
  assert.equal(await badge.isVisible(), false, label + ': privacy label only at the desk entrance');
  await page.locator('#rosterStart').click();
  await page.locator('#sessionNameInput').fill('Synthetic desk');
  const mode = page.locator('[data-session-mode="checkin"]'); await mode.focus(); await page.keyboard.press('Space');
  assert.ok(await page.locator('#sessionDialog').isVisible(), label + ': keyboard mode picker stays open');
  await page.locator('#sessionForm button[type="submit"]').click();
  assert.equal(await badge.isVisible(), false);
  await page.locator('#focusReceptionButton').click();
  await auditHeader(page, label + ': focused reception');
  await page.locator('#exitFocusHeaderButton').click();
  // Hold a real origin lock in a different tab. Do not let a fast development
  // machine hide a lost attendance record between the tap and the disk write.
  const holder = await page.context().newPage();
  try {
    await holder.goto(page.url());
    await holder.evaluate(() => new Promise((ready, reject) => {
      navigator.locks.request('check-in-desk:state-v1', () => new Promise(release => {
        window.releaseTestLock = release; ready();
      })).catch(reject);
    }));
    await page.locator('#receptionSearch').fill('DESK-001'); await page.locator('#receptionSearch').press('Enter');
    assert.equal(await page.locator('#listEmptyTitle').textContent(), language === 'ja' ? '全員の受付が済みました' : 'Everyone is checked in');
    // The old document must go away before its write can acquire the lock.
    await page.reload();
    await holder.evaluate(() => window.releaseTestLock());
    await page.waitForFunction(() => {
      const saved = JSON.parse(localStorage.getItem('check-in-desk:state-v1'));
      const session = saved?.sessions.find(s => s.id === saved.activeSessionId);
      return session?.events.filter(e => e.type === 'checkin').length === 1 && sessionStorage.getItem('check-in-desk:state-v1:pending')===null;
    }, null, {timeout:5000});
  } finally { await holder.close(); }
  assert.equal(await page.locator('#metricPresent').textContent(),'1',label + ': rapid reload cannot drop or duplicate check-in');
  await page.locator('#endSessionButton').click(); await page.locator('#appConfirmOk').click();
  assert.equal(await badge.isVisible(), page.viewportSize().width > 820 && (width > PHONE_WIDTH));
}
// Geometry is intentionally checked in a native engine: opening/cancelling a
// picker or confirmation must not reflow the two backup actions.
async function checkDataControls(page, language, label) {
  await page.locator('[data-page-key="data"]:visible').click();
  const actions = ['copySummaryButton','exportBackupButton','importBackupButton','restoreSampleButton','resetAllButton'];
  for (const id of actions) {
    const inside = await page.locator('#'+id).evaluate(el => {
      const r=el.getBoundingClientRect(); return r.height>=44 && r.left>=0 && r.right<=innerWidth+1;
    });
    assert.ok(inside, label+': '+id+' tap target and width');
  }
  const positions = () => page.locator('.data-transfer-actions button').evaluateAll(nodes =>
    nodes.map(el=>{const r=el.getBoundingClientRect();return [Math.round(r.x+scrollX),Math.round(r.y+scrollY)];}));
  const before = await positions(), totals = await page.locator('#dataPage .metric-grid').innerText();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#importBackupButton').click(); await (await chooser).setFiles([]);
  assert.deepEqual(await positions(), before, label+': cancelled picker preserves backup geometry');
  await page.locator('#resetAllButton').click();
  await page.waitForFunction(()=>document.activeElement.id==='appConfirmCancel');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#appConfirmDialog').isVisible(),false);
  assert.deepEqual(await positions(), before, label+': cancel deletion preserves backup geometry');
  assert.equal(await page.locator('#dataPage .metric-grid').innerText(),totals);
  await page.locator('[data-page-key="reception"]:visible').click();
}
async function main() {
  fs.mkdirSync(artifacts, {recursive:true});
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH} : {});
  try {
    const cases = [];
    for (const language of ['ja', 'en']) {
      for (const [width, height] of [[1360,900], [PHONE_WIDTH + 1,568], [PHONE_WIDTH,568], [320,568], [360,640], [390,844], [393,252]]) cases.push({file:'dist/index.html', language, width, height});
    }
    // Also load the compressed and root download variants, without duplicating the full matrix.
    cases.push({file:'dist/index.self-extract.html', language:'en', width:360, height:640});
    cases.push({file:'check-in-desk.html', language:'ja', width:1360, height:900});
    for (const {file, language, width, height} of cases) {
      const context = await browser.newContext({viewport:{width,height}, locale:language, reducedMotion:'reduce'});
      const page = await context.newPage();
      const errors = [], requests = [];
      const label = `${file} ${language} ${width}x${height}`;
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
      page.on('request', request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
      try {
        await page.goto(pathToFileURL(path.resolve(file)).href);
        await page.locator(HELP).waitFor();
        if (await page.locator('html').getAttribute('lang') !== language) await page.locator(LANGUAGE).click();
        assert.equal((await page.locator('[data-i18n="localBadge"]').textContent()).trim(), language === 'en' ? 'Fully local processing' : '完全ローカル処理', label + ': privacy wording');
        assert.equal(await page.locator('body > footer').isVisible(), page.viewportSize().width > 820, label + ': informational footer breakpoint');
        const badge = page.locator('.local-badge');
        assert.equal(await badge.isVisible(), page.viewportSize().width > 820 && (width > 600), label + ': preserve existing badge visibility');
        if (await badge.isVisible()) {
          const box = await badge.boundingBox(), text = await page.locator('[data-i18n="localBadge"]').boundingBox();
          assert.ok(box && text && box.x >= 0 && box.x + box.width <= width + 1 && text.x >= box.x && text.x + text.width <= box.x + box.width + 1, label + ': local-processing badge fits');
        }
        await exerciseActions(page, width, height, label);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label + ': page width');
        // Responsive changes must not leave the informational footer in a stale state.
        await page.setViewportSize({width:PHONE_WIDTH + 1, height});
        assert.equal(await page.locator('body > footer').isVisible(), page.viewportSize().width > 820, label + ': wider resize');
        await page.setViewportSize({width:PHONE_WIDTH, height});
        assert.equal(await page.locator('body > footer').isVisible(), false, label + ': phone resize');
        await page.setViewportSize({width,height});
        // Capture the actual viewport after resize, not a stitched full-page image of fixed controls.
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await checkActions(page, width, height, label);
        if (file === 'dist/index.html' && [1360,320].includes(width)) await page.screenshot({path:path.join(artifacts, `${language}-${width}.png`)});

        await auditHeader(page, label);
        await page.locator(HELP).click();
        const visibleHelpText = await page.locator('#helpDialog').innerText();
        assert.doesNotMatch(visibleHelpText, /(?:EN\s*\/\s*JA|JA\s*[\/／]\s*EN|ヘッダーのEN|Use EN in the header)/, label + ': redundant language instructions removed');
        assert.match(visibleHelpText, language === 'ja' ? /検索条件.*保存済みデータ/ : /search and saved data/i, label + ': useful adjacent Help guidance retained');

        const body = page.locator('#helpDialog .dialog-body');
        await body.evaluate(el => { el.scrollTop = el.scrollHeight; });
        await page.locator('#helpDialog .build-details > summary').focus();
        await page.keyboard.press('Enter');
        assert.ok(await page.locator('#helpDialog').isVisible(), label + ': keyboard disclosure must not dismiss Help');
        assert.equal(await page.locator('#buildVersion').textContent(), 'v' + require('../app.config.json').version);
        assert.match(await page.locator('#builtAt').textContent(), /UTC$/);
        const finalItem = page.locator('#builtAt');
        await finalItem.scrollIntoViewIfNeeded();
        const end = await finalItem.evaluate(el => { const r = el.getBoundingClientRect(), b = el.closest('.dialog-body').getBoundingClientRect(), d = el.closest('dialog').getBoundingClientRect(); return {top:r.top,bottom:r.bottom,clipTop:Math.max(0,b.top,d.top),clipBottom:Math.min(innerHeight,b.bottom,d.bottom)}; });
        assert.ok(end.top >= end.clipTop - 1 && end.bottom <= end.clipBottom + 1, label + ': final Help guidance reachable ' + JSON.stringify(end));
        assert.ok(await body.evaluate(el => el.scrollWidth <= el.clientWidth + 1), label + ': Help width');
        const header = await page.locator('#helpDialog .dialog-head, #helpDialog .dialog-header').boundingBox();
        assert.ok(header && header.y >= 0 && header.y + header.height <= height, label + ': Help header visible');
        const beforeScroll = await page.evaluate(() => scrollY);
        await page.mouse.move(2, Math.floor(height / 2));
        await page.mouse.wheel(0,400);
        await page.waitForTimeout(100);
        assert.equal(await page.evaluate(() => scrollY), beforeScroll, label + ': modal background locked');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#helpDialog').isVisible(), false, label + ': Escape closes Help');
        await page.locator(HELP).click();
        await page.locator('#helpDialog').locator(CLOSE).first().click();
        assert.equal(await page.locator('#helpDialog').isVisible(), false, label + ': Help reopens and closes');
        if (file === 'dist/index.html' && [1360,320].includes(width)) {
          await checkDataControls(page,language,label);
          await checkFirstSession(page,language,width,label);
        }
        assert.deepEqual(errors, [], label + ': console errors');
        assert.deepEqual(requests, [], label + ': no external runtime requests');
        console.log('PASS ' + label);
      } catch (error) {
        await page.screenshot({path:path.join(artifacts,'failure.png')}).catch(() => {});
        throw new Error(label + ': ' + error.message, {cause:error});
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
