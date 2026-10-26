const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { WorkspaceDatabase } = require('../dist-electron/electron/infrastructure/database');
const { CareerRepository } = require('../dist-electron/electron/features/career/repository');
const { NativeCareerSheets } = require('../dist-electron/electron/features/career/nativeSheets');
const { profileSchema, applicationSchema } = require('../dist-electron/shared/career');
const { visibleLogHeaders, displayDate } = require('../dist-electron/shared/careerWorkbook');
const { NativeSheetsFixture } = require('./native-sheets-fixture.cjs');

// Synthetic data and isolated SQLite only. Never reads credentials or calls Google.
async function run(count, descriptionBytes) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workfolio-perf-'));
  const db = new WorkspaceDatabase(root);
  try {
    const repo = new CareerRepository(db, { seal: s => s, open: s => s });
    const profile = repo.saveProfile(profileSchema.parse({ id: randomUUID(), name: 'Benchmark', sheetId: 'synthetic-sheet', createdAt: 1, updatedAt: 1 }));
    const rows = [[...visibleLogHeaders]], ids = [], description = 'x'.repeat(descriptionBytes);
    const base = applicationSchema.parse({ id: randomUUID(), profileId: profile.id, date: '2026-10-24', title: 'Engineer', company: 'Synthetic', url: 'https://example.com/job', createdAt: 1, updatedAt: 1 });
    const insert = db.connection.prepare('INSERT INTO career_applications(id,profile_id,data) VALUES(?,?,?)');
    db.transaction(() => {
      for (let i = 0; i < count; i++) {
        const date = new Date(Date.UTC(2026, 9, 24 - Math.floor(i / 100))).toISOString().slice(0, 10);
        if (i % 100 === 0) rows.push(['', '', displayDate(date)]);
        const id = randomUUID(), url = `https://example.com/job/${i}`;
        rows.push([i % 100 + 1, displayDate(date), 'Engineer ' + i, 'Synthetic', url, description, 'Python', '', 'Not Applied']);
        const app = {...base, id, date, title: 'Engineer ' + i, url, description, sheetTab: 'Links', sheetRow: rows.length};
        ids.push(id);
        insert.run(id, profile.id, JSON.stringify(app));
      }
    });
    const transport = new NativeSheetsFixture();
    transport.add('synthetic-sheet', { Overview: [['Date']], Blacklist: [['Company']], Links: rows, Info: [['Name', 'Benchmark']], 'Links - old': [[...visibleLogHeaders]] });
    const summary = { titles: { Overview: 'Overview', Blacklist: 'Blacklist', Links: 'Links', Info: 'Info', 'Links - old': 'Links - old' }, overview: [], applicationIds: ids, redCount: 0, commonDiffers: false, loadedAt: 1, sourceSheetId: profile.sheetId };
    db.connection.prepare('INSERT INTO career_settings(key,data) VALUES(?,?)').run('native-sheet:' + profile.id, JSON.stringify(summary));
    let writeFinished = 0;
    const request = async (...args) => {
      const value = await transport.request(...args);
      if (args[2] === 'POST') writeFinished = performance.now();
      return value;
    };
    const service = new NativeCareerSheets(repo, { request }, { now: () => new Date('2026-10-24T12:00:00Z') });
    const measure = async (name, fn) => {
      transport.calls.length = 0;
      writeFinished = 0;
      const started = performance.now();
      await fn();
      const ended = performance.now();
      return { operation: name, ms: Math.round(ended - started), afterWriteMs: writeFinished ? Math.round(ended - writeFinished) : null, requests: transport.calls.length, sheetReads: transport.calls.filter(c => c.method === 'GET' && c.url.includes('sheets.googleapis.com')).length };
    };
    const added = { ...base, id: randomUUID(), url: 'https://example.com/new', description, title: 'Added', date: '2026-10-24' };
    const results = [];
    results.push(await measure('add 1 at newest date', () => service.append(profile.id, [added])));
    results.push(await measure('delete added job', () => service.remove(profile.id, [added.id])));
    results.push(await measure('read cached list', async () => { service.applications(profile.id, true); }));
    return { jobs: count, descriptionBytes, results };
  } finally {
    db.close();
    const resolved = path.resolve(root);
    if (!resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) || !path.basename(resolved).startsWith('workfolio-perf-')) throw new Error('Unsafe benchmark cleanup path');
    fs.rmSync(resolved, { recursive: true, force: true });
  }
}
(async () => {
  for (const [rows, bytes] of [[100, 2048], [1000, 2048], [10000, 2048], [10000, 20480]]) {
    console.log(JSON.stringify(await run(rows, bytes)));
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
