import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targets = process.argv.slice(2);
const verifyParity = !targets.length;
if (verifyParity) targets.push('src/index.template.html', 'dist/index.html', 'check-in-desk.html', 'dist/index.self-extract.html');
function readHtml(file) {
  const html=fs.readFileSync(path.resolve(root,file),'utf8');
  const payload=html.match(/<script id="self-extract-payload"[^>]*>([^<]+)<\/script>/)?.[1];
  return payload?gunzipSync(Buffer.from(payload,'base64')).toString('utf8'):html;
}

// Source contracts only: the VM below does not calculate layout or dispatch
// real wheel/touch input. Native browser QA must verify the short-height case.
function cssRule(html, selector) {
  const css = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(m => m[1].split(',').some(s => s.trim() === selector));
  assert.ok(rule, `CSS rule exists: ${selector}`);
  return Object.fromEntries(rule[2].split(';').filter(s => s.includes(':')).map(s => {
    const colon = s.indexOf(':'); return [s.slice(0, colon).trim(), s.slice(colon + 1).trim()];
  }));
}
for (const file of [...targets, 'components/confirm-dialog.html']) {
  test(`${file}: CSS locks both page scroll containers only while a native modal is open`, () => {
    const html = readHtml(file);
    for (const selector of ['html:has(dialog:modal)', 'body:has(dialog:modal)']) {
      const rule = cssRule(html, selector);
      assert.equal(rule.overflow, 'hidden');
      assert.equal(rule['overscroll-behavior'], 'none');
    }
  });
  test(`${file}: CSS bounds confirmation and gives its body the shrinkable scroll region`, () => {
    const html = readHtml(file), component = file === 'components/confirm-dialog.html';
    const outer = cssRule(html, component ? '.app-confirm-dialog' : 'dialog');
    assert.equal(outer['max-height'], 'min(760px, calc(100dvh - 28px))');
    assert.equal(outer.overflow, 'hidden');
    const open = cssRule(html, component ? '.app-confirm-dialog[open]' : 'dialog[open]');
    assert.equal(open.display, 'flex'); assert.equal(open['flex-direction'], 'column');
    assert.equal(cssRule(html, '.app-confirm-header').flex, '0 0 auto');
    const body = cssRule(html, '.app-confirm-body');
    assert.equal(body.flex, '1 1 auto'); assert.equal(body['min-height'], '0');
    assert.equal(body['overflow-y'], 'auto'); assert.equal(body['overscroll-behavior'], 'contain');
    const markup = html.match(/<dialog class="app-confirm-dialog"[\s\S]*?<\/dialog>/)?.[0];
    assert.match(markup, /class="app-confirm-header"[\s\S]*?id="appConfirmClose"[\s\S]*?class="app-confirm-body"[\s\S]*?id="appConfirmMessage"[\s\S]*?id="appConfirmCancel"[\s\S]*?id="appConfirmOk"/);
  });
}
if (verifyParity) test('source, readable, root download and decompressed release have identical application runtime', () => {
  const runtime = file => {
    const html = readHtml(file).replace(/\r\n/g, '\n');
    return html.slice(html.indexOf('const translations ='), html.lastIndexOf('</script>')).trim();
  };
  const source = runtime(targets[0]);
  for (const target of targets.slice(1)) assert.equal(runtime(target), source, target);
});

// Minimal DOM boundary for the real inline application. This is intentionally
// not a browser/layout test; cloud-preview QA separately covers rendered UI.
function boot(file, language = 'en') {
  const html = readHtml(file);
  const nodes = new Map(), all = [];
  let activeElement = null;
  const downloads=[], blobs=new Map();
  let fileRead=null;
  class Element {
    constructor(attributes = '') {
      this.attributes = new Map([...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
      this.dataset = Object.fromEntries([...this.attributes].filter(([k]) => k.startsWith('data-')).map(([k, v]) => [k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase()), v]));
      this.classes = new Set((this.attributes.get('class') || '').split(/\s+/));
      this.classList = {
        add: (...names) => names.forEach(name => this.classes.add(name)),
        remove: (...names) => names.forEach(name => this.classes.delete(name)),
        contains: name => this.classes.has(name),
        toggle: (name, value = !this.classes.has(name)) => { value ? this.classes.add(name) : this.classes.delete(name); return value; },
      };
      this.listeners = new Map(); this.value = ''; this.innerHTML = ''; this.textContent = '';
      this.open = false; this.isConnected = true; this.disabled=/\bdisabled\b/.test(attributes);
    }
    addEventListener(type, handler) { const list = this.listeners.get(type) || []; list.push(handler); this.listeners.set(type, list); }
    dispatch(type, values = {}) {
      const event = { target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...values };
      for (const handler of this.listeners.get(type) || []) handler(event);
      return event;
    }
    click() { if(this.disabled)return; if(this.tagName==='A')downloads.push({filename:this.download,blob:blobs.get(this.href)}); return this.dispatch('click'); }
    focus() { activeElement = this; }
    select() { this.focus(); }
    showModal() { this.open = true; }
    close() { this.open = false; this.dispatch('close'); }
    getBoundingClientRect() { return {left:10,top:10,right:100,bottom:100}; }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    removeAttribute(name) { this.attributes.delete(name); }
    querySelector(selector) { return node(`${this.attributes.get('id') || 'child'} ${selector}`); }
    get options() { const decode=s=>s.replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&'); return [...this.innerHTML.matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)].map(m => ({value:decode(m[1]),label:decode(m[2])})); }
  }
  function node(selector) { if (!nodes.has(selector)) { if(/^#[\w-]+$/.test(selector))return null; nodes.set(selector, new Element()); } return nodes.get(selector); }
  for (const match of html.matchAll(/<\w+\s+([^>]*)>/g)) {
    const element = new Element(match[1]); all.push(element);
    const id = element.getAttribute('id'); if (id) nodes.set(`#${id}`, element);
  }
  const filters = [...html.matchAll(/<button\s+([^>]*\bdata-reception-filter="[^"]+"[^>]*)>/g)].map(m => new Element(m[1]));
  const modes = [...html.matchAll(/<button\s+([^>]*\bdata-session-mode="[^"]+"[^>]*)>/g)].map(m => new Element(m[1]));
  const document = {
    querySelector: node,
    createElement(tag) { const element=new Element();element.tagName=tag.toUpperCase();return element; },
    querySelectorAll: selector => selector === '.segment[data-reception-filter]' ? filters : selector === '#sessionModePicker [data-session-mode]' ? modes : /^\[data-[\w-]+\]$/.test(selector) ? all.filter(el => el.getAttribute(selector.slice(1,-1)) !== null) : [],
    documentElement: {}, body: new Element(), addEventListener() {},
    get activeElement() { return activeElement; },
  };
  const members = [
    {id:'synthetic-a',name:'Synthetic Alpha',externalId:'FAKE-001',group:'Test A',note:''},
    {id:'synthetic-b',name:'Synthetic Beta',externalId:'FAKE-002',group:'Test B',note:''},
    {id:'synthetic-c',name:'Synthetic Gamma',externalId:'FAKE-003',group:'Test A',note:''},
  ];
  const data = {schemaVersion:1,members,sessions:[],activeSessionId:null,sampleDismissed:true};
  const stored = new Map([['check-in-desk:state-v1',JSON.stringify(data)],['check-in-desk:language',language]]);
  const context = vm.createContext({document,window:{addEventListener(){},scrollTo(){}},HTMLElement:Element,navigator:{language,locks:{request:(_name,commit)=>Promise.resolve(commit())}},
    localStorage:{getItem:k=>stored.get(k)||null,setItem:(k,v)=>stored.set(k,v)},sessionStorage:{getItem:()=>null,setItem(){}},
    Blob,URL:{createObjectURL(blob){const url=`blob:test-${blobs.size}`;blobs.set(url,blob);return url;},revokeObjectURL:url=>blobs.delete(url)},
    FileReader:class {readAsText(file){this.result=file.content;fileRead=this.onload();}},Intl,TextDecoder,TextEncoder,Uint8Array,atob,btoa,structuredClone,
    setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:fn=>fn(),matchMedia:()=>({matches:true}),
  });
  let script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(m => m[1].includes('function renderReception()'))?.[1];
  assert.ok(script, `application script exists in ${file}`);
  script = script.replace('__APP_CONFIG_JSON__',fs.readFileSync(path.join(root,'app.config.json'),'utf8')).replace('__BUILD_MANIFEST_JSON__','{}').replace('__EMBEDDED_ASSET_BUNDLE_JSON__','{}');
  // Expose closures only in this test VM. Product code is executed unchanged.
  const end = script.lastIndexOf('})();');
  script = script.slice(0,end) + 'globalThis.app={get state(){return state;},activeSession,renderReception,applyLanguage,reopenSession,visibleReceptionPeople,personStatus,endSession,exportAttendance,exportSessionAttendance,importBackup,resetAll,submitWalkIn};\n' + script.slice(end);
  vm.runInContext(script,context,{filename:file});
  const app = context.app;
  return {
    ...app, get state(){return app.state;}, node, filters, modes, stored, downloads, document,
    async restore(data){app.importBackup({content:JSON.stringify({app:'check-in-desk',data})});node('#appConfirmOk').click();await fileRead;},
    failWrites(){context.localStorage.setItem=()=>{throw new Error('QuotaExceededError');};},
    async reset(){const pending=app.resetAll();node('#appConfirmOk').click();await pending;},
    openExport(){node('#exportReceptionButton').click();},
    submitExport(){node('#receptionExportForm').dispatch('submit');},
    get focused(){return activeElement;},
    filter(value){filters.find(b=>b.dataset.receptionFilter===value).click();},
    search(value){node('#receptionSearch').value=value;node('#receptionSearch').dispatch('input');},
    groupValue(label){return node('#receptionGroupFilter').options.find(o=>o.label===label)?.value;},
    group(label){node('#receptionGroupFilter').value=label?this.groupValue(label):'';assert.notEqual(node('#receptionGroupFilter').value,undefined,`group option ${label}`);node('#receptionGroupFilter').dispatch('change');},
    start(mode='checkin'){node('#sessionNameInput').value='Synthetic session';modes.find(b=>b.dataset.sessionMode===mode).click();node('#sessionForm').dispatch('submit');return app.activeSession();},
    async end(){const pending=app.endSession();node('#appConfirmOk').click();await pending;},
    key(event={key:'Enter'}){return node('#receptionSearch').dispatch('keydown',event);},
  };
}
function selected(app, expected) {
  for (const button of app.filters) {
    const active = button.dataset.receptionFilter === expected;
    assert.equal(button.classList.contains('is-active'),active,`${button.dataset.receptionFilter} visual state`);
    assert.equal(button.getAttribute('aria-pressed'),String(active),`${button.dataset.receptionFilter} accessible state`);
  }
}
function visible(app){return Array.from(app.visibleReceptionPeople(app.activeSession()),p=>p.memberId);}

for (const file of targets) for (const language of ['ja','en']) {
  const label = `${file} / ${language}`;
  for (const how of ['cancel', 'close', 'escape', 'backdrop']) test(`${label}: repeated confirmation ${how} preserves records and restores opener focus`, async () => {
    const app = boot(file, language), session = app.start();
    session.name = 'Synthetic long session name '.repeat(8);
    const before = JSON.stringify(app.state), opener = app.node('#endSessionButton');
    for (let cycle = 0; cycle < 2; cycle++) {
      opener.focus(); const pending = app.endSession();
      assert.equal(app.node('#appConfirmDialog').open, true);
      assert.equal(app.focused, app.node('#appConfirmCancel'));
      if (how === 'cancel') app.node('#appConfirmCancel').click();
      if (how === 'close') app.node('#appConfirmClose').click();
      if (how === 'escape') app.node('#appConfirmDialog').dispatch('cancel');
      if (how === 'backdrop') app.node('#appConfirmDialog').dispatch('click', {clientX: 0, clientY: 0});
      await pending;
      assert.equal(app.node('#appConfirmDialog').open, false);
      assert.equal(app.focused, opener);
      assert.equal(JSON.stringify(app.state), before);
    }
  });
  test(`${label}: render derives visual and accessible filter state`, () => {
    const app=boot(file,language);app.start();selected(app,'pending');
    for(const filter of ['present','all','pending']) {app.filter(filter);selected(app,filter);app.applyLanguage();selected(app,filter);}
  });
  test(`${label}: starting another session clears old search and filters`, async () => {
    const app=boot(file,language);const first=app.start();app.filter('present');app.group('Test A');app.search('zz-not-a-person');await app.end();
    const second=app.start();assert.notEqual(second.id,first.id);assert.equal(app.node('#receptionSearch').value,'');
    assert.equal(app.node('#receptionGroupFilter').value,'');selected(app,'pending');assert.equal(visible(app).length,3);assert.equal(first.events.length,0);
  });
  test(`${label}: reopening an ended session resets controls without changing attendance`, async () => {
    const app=boot(file,language);const first=app.start();app.search('FAKE-001');app.key();await app.end();
    app.start();app.filter('all');app.group('Test B');app.search('zz-not-a-person');await app.end();
    app.reopenSession(first.id);assert.equal(app.node('#receptionSearch').value,'');assert.equal(app.node('#receptionGroupFilter').value,'');
    selected(app,'pending');assert.deepEqual(visible(app),['synthetic-b','synthetic-c']);assert.equal(first.events.length,1);
  });
  test(`${label}: rerender and blocked reopen preserve current session controls`, async () => {
    const app=boot(file,language);const old=app.start();await app.end();const current=app.start();
    app.filter('all');app.group('Test A');app.search('Gamma');app.renderReception();app.applyLanguage();app.reopenSession(old.id);
    assert.equal(app.activeSession().id,current.id);assert.equal(app.node('#receptionSearch').value,'Gamma');assert.equal(app.node('#receptionGroupFilter').value,app.groupValue('Test A'));
    assert.deepEqual(visible(app),['synthetic-c']);
  });
  for(const mode of ['checkin','entryexit']) for(const [name,flags] of [['composition',{isComposing:true}],['IME 229',{keyCode:229}],['held key',{repeat:true}]]) {
    test(`${label}: ${mode} ignores ${name} Enter without clearing search`, () => {
      const app=boot(file,language);const session=app.start(mode);app.search('FAKE-001');
      const event=app.key({key:'Enter',...flags});assert.equal(session.events.length,0);assert.equal(app.node('#receptionSearch').value,'FAKE-001');assert.equal(event.defaultPrevented,false);
      app.key();assert.equal(session.events.length,1,'a later deliberate Enter still works');
    });
  }
  test(`${label}: no match, multiple matches and non-Enter keys do not record attendance`, () => {
    const app=boot(file,language);const session=app.start();
    for(const search of ['zz-not-a-person','Synthetic']){app.search(search);assert.equal(app.key().defaultPrevented,false);}
    app.search('FAKE-001');app.key({key:'a'});assert.equal(session.events.length,0);
  });
  test(`${label}: unique check-in preserves focus and immediate Undo`, () => {
    const app=boot(file,language);const session=app.start();app.search('FAKE-001');assert.equal(app.key().defaultPrevented,true);
    assert.equal(session.events.length,1);assert.equal(session.events[0].type,'checkin');assert.equal(app.node('#receptionSearch').value,'');assert.equal(app.focused,app.node('#receptionSearch'));
    app.node('#appToastAction').click();assert.equal(session.events.length,0);assert.equal(app.personStatus(session,'synthetic-a').present,false);assert.equal(app.focused,app.node('#receptionSearch'));
  });
  test(`${label}: already checked-in result is not recorded again`, () => {
    const app=boot(file,language);const session=app.start();app.search('FAKE-001');app.key();app.filter('present');app.search('FAKE-001');app.key();assert.equal(session.events.length,1);
  });
  test(`${label}: Entry / Exit supports deliberate toggles and Undo, ignores repeat after entry`, () => {
    const app=boot(file,language);const session=app.start('entryexit');app.filter('all');app.search('FAKE-001');app.key();
    app.search('FAKE-001');app.key({key:'Enter',repeat:true});assert.equal(session.events.length,1);assert.equal(app.personStatus(session,'synthetic-a').inside,true);
    app.key();assert.deepEqual(Array.from(session.events,e=>e.type),['enter','exit']);assert.equal(app.personStatus(session,'synthetic-a').inside,false);
    app.node('#appToastAction').click();assert.deepEqual(Array.from(session.events,e=>e.type),['enter']);assert.equal(app.personStatus(session,'synthetic-a').inside,true);
  });
  test(`${label}: Enter without active session is harmless`, () => {const app=boot(file,language);assert.equal(app.key().defaultPrevented,false);assert.equal(app.state.sessions.length,0);});
}

for (const file of targets) for (const language of ['ja','en']) for (const mode of ['checkin','entryexit']) {
  const label = `${file} / ${language} / ${mode}`;
  test(`${label}: literal sentinel and no-group options target distinct participants`, () => {
    const app=boot(file,language);
    app.state.members.forEach((m,i)=>m.group=['__ungrouped__','','group:__ungrouped__'][i]);
    const session=app.start(mode), before=JSON.stringify(app.state);
    const options=app.node('#receptionGroupFilter').options;
    assert.equal(new Set(options.map(o=>o.value)).size,options.length,'each option has its own internal value');
    for(const [group,want] of [['__ungrouped__','synthetic-a'],[language==='ja'?'グループなし':'No group','synthetic-b'],['group:__ungrouped__','synthetic-c']]) {
      app.group(group);app.renderReception();app.applyLanguage();assert.deepEqual(visible(app),[want]);
    }
    assert.equal(JSON.stringify(app.state),before,'filters do not change stored groups or records');
    app.group('__ungrouped__');app.key();assert.equal(session.events[0].personId,'synthetic-a');
    app.node('#appToastAction').click();assert.equal(session.events.length,0);
  });
  test(`${label}: literal sentinel remains selectable without ungrouped people`, () => {
    const app=boot(file,language);app.state.members[0].group='__ungrouped__';app.start(mode);
    app.group('__ungrouped__');assert.deepEqual(visible(app),['synthetic-a']);
  });
}

async function csvDownload(app,index=0){assert.ok(app.downloads[index],'CSV download exists');return Buffer.from(await app.downloads[index].blob.arrayBuffer()).toString('utf8');}
const csvHeader='session,started_at,ended_at,mode,name,id,group,walk_in,status,first_record_at,last_record_at';
function dataRows(text){return text.slice(1).split('\r\n').slice(1).map(row=>row.split(','));}
for(const file of targets) for(const language of ['ja','en']) {
  const label=`${file} / ${language}`;
  test(`${label}: shown export intersects status, group and normalized search with an editable filename`, async()=>{
    const app=boot(file,language), session=app.start();app.search('FAKE-001');app.key();app.filter('all');app.group('Test A');app.search('ＧＡＭＭＡ');
    assert.match(app.node('#exportReceptionButton').textContent,/\(1\)/);app.openExport();
    assert.equal(app.node('#receptionExportDialog').open,true);assert.match(app.node('#receptionExportSummary').textContent,/1/);
    app.node('#receptionExportFilename').value='Front desk.CSV';app.submitExport();
    assert.equal(app.downloads[0].filename,'Front desk.csv');
    assert.equal(await csvDownload(app),'\ufeff'+csvHeader+'\r\n'+`Synthetic session,${session.startedAt},,checkin,Synthetic Gamma,FAKE-003,Test A,0,absent,,`);
    assert.equal(app.node('#receptionExportDialog').open,false);assert.equal(session.events.length,1);
  });
  test(`${label}: pending and checked-in exports preserve visible order and session-only walk-ins`,async()=>{
    const app=boot(file,language),session=app.start();app.search('FAKE-001');app.key();
    app.node('#walkInNameInput').value='Synthetic Walk-in';app.submitWalkIn({preventDefault(){}});
    app.openExport();app.submitExport();let rows=dataRows(await csvDownload(app));
    assert.deepEqual(rows.map(r=>r[4]),['Synthetic Beta','Synthetic Gamma','Synthetic Walk-in']);assert.equal(rows[2][7],'1');assert.ok(rows.every(r=>r[8]==='absent'));
    app.filter('present');app.openExport();app.submitExport();rows=dataRows(await csvDownload(app,1));assert.deepEqual(rows.map(r=>r[4]),['Synthetic Alpha']);assert.equal(rows[0][8],'present');
    app.filter('all');app.openExport();app.submitExport();assert.equal(dataRows(await csvDownload(app,2)).length,4);assert.equal(session.targetMembers.length,4);
  });
  test(`${label}: Entry / Exit present exports include people who entered and subsequently exited`,async()=>{
    const app=boot(file,language),session=app.start('entryexit');app.filter('all');app.search('FAKE-001');app.key();app.search('FAKE-001');app.key();app.filter('present');
    app.openExport();app.submitExport();const rows=dataRows(await csvDownload(app));
    assert.equal(rows.length,1);assert.equal(rows[0][4],'Synthetic Alpha');assert.equal(rows[0][8],'present');assert.equal(rows[0][9],session.events[0].at);assert.equal(rows[0][10],session.events[1].at);assert.equal(app.personStatus(session,'synthetic-a').inside,false);
  });
  test(`${label}: export snapshots quoted rows on open and ignores later roster/filter/session edits`,async()=>{
    const app=boot(file,language);app.state.members[0].name='Synthetic "A",\nLine';const session=app.start();session.name='Desk "A",\nLine';app.search('FAKE-001');
    app.openExport();const started=session.startedAt;app.state.members[0].name='Edited roster';session.name='Changed session';app.search('FAKE-001');app.key();app.search('FAKE-003');app.filter('all');
    app.submitExport();assert.equal(await csvDownload(app),'\ufeff'+csvHeader+'\r\n'+`"Desk ""A"",\nLine",${started},,checkin,"Synthetic ""A"",\nLine",FAKE-001,Test A,0,absent,,`);
  });
  test(`${label}: no active session and zero results cannot open or download a shown export`,()=>{
    const app=boot(file,language);assert.equal(app.node('#exportReceptionButton').disabled,true);app.openExport();app.submitExport();assert.equal(app.downloads.length,0);
    app.start();app.search('no-match');assert.equal(app.node('#exportReceptionButton').disabled,true);assert.match(app.node('#exportReceptionButton').textContent,/\(0\)/);app.openExport();app.submitExport();assert.equal(app.downloads.length,0);assert.equal(app.node('#receptionExportDialog').open,false);
    app.search('FAKE-001');assert.equal(app.node('#exportReceptionButton').disabled,false);
  });
  for(const how of ['cancel','close','escape','backdrop']) test(`${label}: ${how} discards a snapshot, restores focus and keeps the edited name for reopening`,async()=>{
    const app=boot(file,language);app.start();app.search('FAKE-001');app.openExport();app.node('#receptionExportFilename').value='Desk report';
    if(how==='cancel')app.node('#cancelReceptionExportDialog').click();
    if(how==='close')app.node('#closeReceptionExportDialog').click();
    if(how==='escape')app.node('#receptionExportDialog').dispatch('cancel');
    if(how==='backdrop')app.node('#receptionExportDialog').dispatch('click',{clientX:0,clientY:0});
    assert.equal(app.node('#receptionExportDialog').open,false);assert.equal(app.focused,app.node('#exportReceptionButton'));app.submitExport();assert.equal(app.downloads.length,0);
    app.search('FAKE-002');app.openExport();assert.equal(app.node('#receptionExportFilename').value,'Desk report');app.submitExport();assert.equal(app.downloads[0].filename,'Desk report.csv');assert.equal(dataRows(await csvDownload(app))[0][4],'Synthetic Beta');
  });
  test(`${label}: repeated open and submit do not replace a pending snapshot or duplicate downloads`,async()=>{
    const app=boot(file,language);app.start();app.search('FAKE-001');app.openExport();app.node('#receptionExportFilename').value='Keep me';app.search('FAKE-002');app.openExport();
    assert.equal(app.node('#receptionExportFilename').value,'Keep me');app.submitExport();app.submitExport();assert.equal(app.downloads.length,1);assert.equal(dataRows(await csvDownload(app))[0][4],'Synthetic Alpha');
  });
  for(const how of ['end','restore','reset']) test(`${label}: ${how} invalidates the pending export even if a restored session reuses its ID`,async()=>{
    const app=boot(file,language),session=app.start();app.openExport();assert.equal(app.node('#receptionExportDialog').open,true);
    if(how==='end'){await app.end();app.reopenSession(session.id);}
    if(how==='restore'){const replacement=structuredClone(app.state);replacement.sessions[0].name='Restored session';await app.restore(replacement);}
    if(how==='reset')await app.reset();
    assert.equal(app.node('#receptionExportDialog').open,false);app.submitExport();assert.equal(app.downloads.length,0);
  });
  test(`${label}: a delayed close event from an earlier dialog does not cancel a newly opened export`,async()=>{
    const app=boot(file,language);app.start();app.openExport();app.node('#cancelReceptionExportDialog').click();
    app.search('FAKE-002');app.openExport();app.node('#receptionExportDialog').dispatch('close');
    assert.equal(app.node('#receptionExportDialog').open,true);app.submitExport();assert.equal(dataRows(await csvDownload(app))[0][4],'Synthetic Beta');
  });
  test(`${label}: submit rejects a replaced session even before its next render`,()=>{
    const app=boot(file,language);app.start();app.openExport();assert.equal(app.node('#receptionExportDialog').open,true);
    app.state.sessions[0]=structuredClone(app.state.sessions[0]);app.submitExport();
    assert.equal(app.downloads.length,0);assert.equal(app.node('#receptionExportDialog').open,false);
  });
  test(`${label}: filtered export scales to a thousand snapshots without reordering or changing stored data`,async()=>{
    const app=boot(file,language);app.state.members=Array.from({length:1000},(_,i)=>({id:`bulk-${i}`,name:`Person ${i}`,externalId:`ID-${i}`,group:i%2?'Odd':'Even',note:''}));
    const session=app.start();app.group('Odd');const before=JSON.stringify(app.state);app.openExport();app.submitExport();
    const rows=dataRows(await csvDownload(app));assert.equal(rows.length,500);assert.equal(rows[0][5],'ID-1');assert.equal(rows[499][5],'ID-999');assert.equal(JSON.stringify(app.state),before);assert.equal(session.events.length,0);
  });
  test(`${label}: keyboard activation inside the export dialog does not dismiss before submit`,async()=>{
    const app=boot(file,language);app.start();app.search('FAKE-001');app.openExport();
    const submitButton=app.node('#receptionExportForm').querySelector('button[type="submit"]');
    app.node('#receptionExportDialog').dispatch('click',{target:submitButton,clientX:0,clientY:0});
    assert.equal(app.node('#receptionExportDialog').open,true);app.submitExport();assert.equal(dataRows(await csvDownload(app))[0][4],'Synthetic Alpha');
  });
  test(`${label}: full-session and all-history exports retain their original full scope`,async()=>{
    const app=boot(file,language),first=app.start();await app.end();const second=app.start();app.group('Test A');app.search('Gamma');
    app.exportSessionAttendance(second.id);app.exportAttendance();assert.equal(dataRows(await csvDownload(app)).length,3);assert.equal(dataRows(await csvDownload(app,1)).length,6);assert.notEqual(first.id,second.id);
  });
  test(`${label}: file names remove controls/path separators, normalize extension and use a safe fallback`,async()=>{
    const app=boot(file,language);app.start();
    for(const [input,want] of [[' ../A\\B:\u0000*.CSV ','..-A-B-.csv'],[' \u0000 ','Synthetic session-shown.csv'],['report.csv.csv','report.csv']]){
      app.openExport();app.node('#receptionExportFilename').value=input;app.submitExport();assert.equal(app.downloads.at(-1).filename,want);
    }
  });
}

for (const file of targets) for (const language of ['ja','en']) {
  test(`${file} / ${language}: header target, privacy, Help and version remain localized through repeated toggles`, () => {
    const app=boot(file,language), button=app.node('#languageButton');
    for (const current of [language, language==='ja'?'en':'ja', language]) {
      assert.equal(app.document.documentElement.lang,current);
      assert.equal(button.textContent,current==='ja'?'EN':'JA');
      const target=current==='ja'?'英語に切り替え':'Switch to Japanese';
      assert.equal(button.getAttribute('aria-label'),target);assert.equal(button.title,target);
      assert.equal(app.document.querySelectorAll('[data-i18n]').find(el=>el.dataset.i18n==='localBadge').textContent,current==='ja'?'完全ローカル処理':'Fully local processing');
      const help=current==='ja'?'使い方と注意事項':'How to use & notes';
      assert.equal(app.node('#helpButton').getAttribute('aria-label'),help);assert.equal(app.node('#helpButton').title,help);assert.equal(app.node('#helpTitle').textContent,help);
      assert.equal(app.document.querySelectorAll('[data-i18n]').some(el => el.dataset.i18n === 'helpDialogs'), false, 'Help excludes layout audit commentary');
      app.node('#helpButton').click();assert.equal(app.node('#helpDialog').open,true);app.node('#closeHelpButton').click();assert.equal(app.node('#helpDialog').open,false);
      assert.equal(app.node('#versionBadge'),null,'no version in header');
      assert.equal(app.node('#buildVersion').textContent,'v'+JSON.parse(fs.readFileSync(path.join(root,'app.config.json'),'utf8')).version);
      button.click();
    }
  });
  test(`${file} / ${language}: language clicks preserve reception records, combined filters and pending Undo`, () => {
    const app=boot(file,language),session=app.start();app.search('FAKE-001');app.key();
    app.filter('all');app.group('Test A');app.search('FAKE-003');
    const before=JSON.stringify(app.state),stored=app.stored.get('check-in-desk:state-v1');
    for (let i=0;i<2;i++) {
      app.node('#languageButton').click();assert.equal(JSON.stringify(app.state),before);assert.equal(app.stored.get('check-in-desk:state-v1'),stored);
      assert.equal(app.node('#receptionSearch').value,'FAKE-003');assert.equal(app.node('#receptionGroupFilter').value,app.groupValue('Test A'));selected(app,'all');assert.deepEqual(visible(app),['synthetic-c']);
      assert.equal(app.stored.get('check-in-desk:language'),i===0?(language==='ja'?'en':'ja'):language);
    }
    app.node('#appToastAction').click();assert.equal(session.events.length,0,'language toggles retain the reception Undo action');
  });
}

for (const file of targets) test(`${file}: phone footer hides without removing reception navigation`, () => {
  const html = readHtml(file);
  const mobile = html.slice(html.indexOf('@media (max-width: 600px)'), html.indexOf('</style>', html.indexOf('@media (max-width: 600px)')));
  assert.match(mobile, /footer\s*\{\s*display:\s*none;?\s*\}/);
  assert.match(mobile, /\.app-mobile-bottom-bar\s*\{[^}]*display:\s*grid/);
  assert.match(mobile, /body\.has-mobile-bottom-bar\s*\{[^}]*padding-bottom:/);
});

for (const file of targets) for (const lang of ['ja','en']) {
  test(`${file} / ${lang}: reports full attendance separately from an empty search`, () => {
    const app=boot(file,lang); app.start();
    for (const id of ['FAKE-001','FAKE-002','FAKE-003']) {app.search(id);app.key();}
    const done=lang==='ja'?'全員の受付が済みました':'Everyone is checked in';
    assert.equal(app.node('#listEmptyTitle').textContent,done);
    app.search('No match'); assert.notEqual(app.node('#listEmptyTitle').textContent,done);
  });
}

for (const file of targets) {
  const key='check-in-desk:state-v1';
  test(`${file}: corrupt nested backups and future versions leave the current roster intact`,async()=>{
    const app=boot(file), baseline=app.stored.get(key);
    const sample=JSON.parse(fs.readFileSync(path.join(root,'test-data/check-in-desk-backup-test.json'),'utf8')).data;
    for(const corrupt of [
      x=>delete x.members[1].name, x=>{x.sessions[0].targetMembers[0].group={};},
      x=>{x.sessions[0].events[0].id=x.sessions[0].events[1].id;},
      x=>{x.sessions[0].events[0].type='reversal';x.sessions[0].events[0].targetEventId='missing';},
      x=>{x.schemaVersion=2;}
    ]){
      const bad=structuredClone(sample);corrupt(bad);await app.restore(bad);
      assert.equal(app.stored.get(key),baseline);assert.equal(app.node('#appConfirmDialog').open,false);
      assert.equal(app.node('#appToast').dataset.tone,'warning');
    }
    const old=structuredClone(sample);old.members=[];delete old.schemaVersion;
    await app.restore(old);
    assert.deepEqual(JSON.parse(app.stored.get(key)).sessions,old.sessions,'history survives deleted roster members and legacy v1');
  });
  test(`${file}: a stale write cannot replace an update even before the storage event arrives`,()=>{
    const app=boot(file), updated=JSON.parse(app.stored.get(key));
    updated.members.push({id:'another-tab',name:'Other change'});const raw=JSON.stringify(updated);
    app.stored.set(key,raw);app.start();
    assert.equal(app.stored.get(key),raw);assert.equal(app.node('#appToast').dataset.tone,'warning');
  });
  test(`${file}: failed writes retain exportable edits and cannot claim a successful restore/reset`,async()=>{
    const app=boot(file), raw=app.stored.get(key);app.failWrites();app.start();
    assert.equal(app.stored.get(key),raw);assert.equal(app.node('#appToast').dataset.tone,'warning');
    const memory=JSON.stringify(app.state);
    app.node('#exportBackupButton').click();
    assert.deepEqual(JSON.parse(await app.downloads.at(-1).blob.text()).data,JSON.parse(memory));
    await app.restore({members:[],sessions:[],sampleDismissed:true});await app.reset();
    assert.equal(JSON.stringify(app.state),memory);assert.equal(app.stored.get(key),raw);
    assert.equal(app.node('#appToast').dataset.tone,'warning');
  });
}

for (const file of targets) for (const language of ['ja', 'en']) {
  const label = file + ' / ' + language;
  test(label + ': Here now distinguishes re-entry from having attended; Undo, correction and restore recalculate the count', async () => {
    const app = boot(file, language), session = app.start('entryexit');
    const here = app.filters.find(b => b.dataset.receptionFilter === 'inside');
    const count = () => Number(app.node('#insideCountPill').textContent);
    const move = id => { app.filter('all'); app.search(id); app.key(); };
    assert.ok(here && !here.hidden);
    assert.equal(count(), 0);
    move('FAKE-001'); move('FAKE-002'); move('FAKE-001');
    app.filter('inside'); selected(app, 'inside');
    assert.equal(count(), 1); assert.deepEqual(visible(app), ['synthetic-b']);
    app.filter('present'); assert.deepEqual(visible(app), ['synthetic-a', 'synthetic-b']);
    move('FAKE-001'); app.filter('inside'); assert.equal(count(), 2);
    app.group('Test A'); app.search('ＡＬＰＨＡ'); assert.deepEqual(visible(app), ['synthetic-a']);
    app.openExport(); app.submitExport(); assert.deepEqual(dataRows(await csvDownload(app)).map(r => r[5]), ['FAKE-001']);
    app.key(); assert.deepEqual(visible(app), []); assert.equal(count(), 1); assert.equal(app.node('#exportReceptionButton').disabled, true);
    app.node('#appToastAction').click(); assert.equal(count(), 2);
    app.group(''); app.search(''); assert.deepEqual(visible(app), ['synthetic-a', 'synthetic-b']);
    // Old v1 backups store only events, not occupancy. A correction can undo another correction.
    const last = session.events.at(-1);
    session.events.push({id:'correction-1',personId:last.personId,type:'reversal',at:last.at,targetEventId:last.id});
    app.renderReception(); assert.equal(count(), 1);
    session.events.push({id:'correction-2',personId:last.personId,type:'reversal',at:last.at,targetEventId:'correction-1'});
    const backup = JSON.parse(JSON.stringify(app.state));
    await app.restore(backup); app.filter('inside'); assert.equal(count(), 2);
    assert.deepEqual(visible(app), ['synthetic-a', 'synthetic-b']);
  });
  test(label + ': Here now is hidden in check-in mode, including after an entry / exit session ends', async () => {
    const app = boot(file, language), here = app.filters.find(b => b.dataset.receptionFilter === 'inside');
    assert.ok(here?.hidden);
    app.start('entryexit'); assert.equal(here.hidden, false);
    app.filter('inside'); await app.end(); assert.equal(here.hidden, true);
    app.start('checkin'); assert.equal(here.hidden, true); selected(app,'pending');
  });
}

// Exercise the same preview and confirm controls used by a real file selection.
function rosterUpload(app,content,mode='update') {
  app.node('#rosterCsvInput').dispatch('change',{target:{files:[{content}]}});
  assert.equal(app.node('#csvPreviewDialog').open,true);
  app.node('#csvImportMode').value=mode; app.node('#csvImportMode').dispatch('change');
}
for (const file of targets) {
  test(`${file}: ID update preserves session snapshots and empty fields; Undo restores the roster only`,async()=>{
    const app=boot(file); app.start(); await app.end(); app.start('entryexit');
    const history=JSON.stringify(app.state.sessions), roster=JSON.stringify(app.state.members);
    rosterUpload(app,'\ufeff名前,ID,グループ,メモ\r\nRenamed,FAKE-001,,Changed\r\nSynthetic Beta,FAKE-002,,\r\nNew member,001,Group,\r\nNewer member,1,Group,\r\nMissing ID,,Group,');
    assert.match(app.node('#csvDiffCounts').textContent,/2.*1.*1.*1/);
    assert.match(app.node('#csvPreviewList').innerHTML,/Synthetic Alpha/);
    app.node('#confirmCsvImportButton').click(); app.node('#confirmCsvImportButton').click();
    const [m]=app.state.members; assert.equal(m.name,'Renamed');assert.equal(m.group,'Test A');assert.equal(m.note,'Changed');
    assert.equal(app.state.members.length,5); assert.equal(app.state.members[3].externalId,'001');assert.equal(app.state.members[4].externalId,'1');
    assert.equal(JSON.stringify(app.state.sessions),history);
    assert.equal(JSON.parse(app.stored.get('check-in-desk:state-v1')).members[0].name,'Renamed');
    app.node('#appToastAction').click();assert.equal(JSON.stringify(app.state.members),roster);assert.equal(JSON.stringify(app.state.sessions),history);
  });
  test(`${file}: ambiguous IDs and names, invalid sibling rows, repeated headers never update anyone`,()=>{
    const app=boot(file), original=JSON.stringify(app.state.members);
    for(const csv of [
      'name,id\nFirst,FAKE-001\n'+ 'x'.repeat(122)+',FAKE-001',
      'name,id\nSynthetic Alpha,UNUSED\nSynthetic Beta,\nSynthetic Gamma,FAKE-001',
      'name,id\nOne,abc\nTwo,ABC\nThree, FAKE-001 ',
      'name,id\nTwins,New-ID\nTwins,Other-ID',
      '名前,ID,備考,note\nChanged,FAKE-001,a,b',
      '名前,メモ\nSynthetic Alpha,new'
    ]){
      rosterUpload(app,csv);assert.equal(app.node('#confirmCsvImportButton').disabled,true,csv);
      app.node('#cancelCsvPreviewDialog').click();
    }
    assert.equal(JSON.stringify(app.state.members),original);
  });
  test(`${file}: partial column update, skipped new ID without a name, cancellation and existing append-only path`,()=>{
    const app=boot(file);
    rosterUpload(app,'id,note\nFAKE-001,Note only\nNEW,Missing name'); assert.match(app.node('#csvDiffCounts').textContent,/0.*1.*0.*1/);
    app.node('#closeCsvPreviewDialog').click(); assert.equal(app.state.members[0].note,'');
    rosterUpload(app,'id,note\nFAKE-001,Note only');app.node('#confirmCsvImportButton').click();assert.equal(app.state.members[0].note,'Note only');assert.equal(app.state.members[0].name,'Synthetic Alpha');
    rosterUpload(app,'name,id\nSynthetic Alpha,FAKE-001\nNewcomer,N','add');
    app.node('#confirmCsvImportButton').click();assert.equal(app.state.members.length,4);assert.equal(app.state.members.at(-1).name,'Newcomer');
  });
  test(`${file}: stale preview and write failure never overwrite durable roster or report success`,()=>{
    for(const failure of ['stale','quota']){
      const app=boot(file), key='check-in-desk:state-v1';rosterUpload(app,'name,id\nChanged,FAKE-001');
      if(failure==='stale'){const other=JSON.parse(app.stored.get(key));other.members[0].name='Other tab';app.stored.set(key,JSON.stringify(other));}
      else app.failWrites();
      const raw=app.stored.get(key);app.node('#confirmCsvImportButton').click();
      assert.equal(app.stored.get(key),raw);assert.notEqual(app.node('#appToastAction').textContent,'Undo');
    }
  });
}
