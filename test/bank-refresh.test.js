const test = require('node:test');
const assert = require('node:assert/strict');
const {BANK_RELEASE,BANK_RELEASE_SIZE,buildReplacement} = require('../src/bank-refresh');

test('the easier release builds exactly one full game and reuses its checkpoint', async () => {
  let saved, calls = 0;
  const options = {
    load: () => saved,
    save: batch => {saved = structuredClone(batch);},
    records: games => games.map(game => game.id),
    categories: () => [],
    generate: async () => {
      calls++;
      if(calls === 1) throw new Error('temporary API failure');
      return structuredClone(require('../content/new-style-pilot.json'));
    }
  };
  await assert.rejects(buildReplacement(options), /temporary API failure/);
  assert.equal(calls, 1); assert.equal(saved, undefined);
  const games = await buildReplacement(options);
  assert.equal(BANK_RELEASE_SIZE, 1); assert.equal(games.length, 1); assert.equal(calls, 2);
  assert.equal(games[0].source, 'openai-api');
  assert.equal(games[0].id, `${BANK_RELEASE}-1`);
  assert.equal(games[0].difficultyProfile, 'household-25-percent-easier');
  assert.equal(require('../src/game').validateGame(games[0]),true);
  assert.equal(require('../src/game').gameClueRecords(games[0]).length,61);
  assert.deepEqual(await buildReplacement(options), games);
  assert.equal(calls, 2);
});

test('installing the easier game preserves unused stock, history and restart state', async t => {
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'jeop-easier-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const old=structuredClone(require('../content/new-style-pilot.json'));old.id='unused-paid-board';
 fs.writeFileSync(path.join(dir,'game-bank.json'),JSON.stringify({version:3,release:'archive-breadth-2026-11-14',games:[old],repairQueue:[]}));
 const history={version:1,lastWinnerKey:'jason',players:{jason:{wins:3}},usedClues:[],games:[{id:'last-night'}]};
 fs.writeFileSync(path.join(dir,'history.json'),JSON.stringify(history));
 // A mock generation call isolates release persistence from paid API requests.
 const run=()=>execFileSync(process.execPath,['-e',`
 const fs=require('node:fs');const game=require('./src/game');
 game.generateGame=async()=>{fs.appendFileSync(process.env.DATA_DIR+'/calls','1');return structuredClone(game.EMERGENCY_GAME);};
 require('./server');setTimeout(()=>process.exit(0),100);
 `],{cwd:path.join(__dirname,'..'),env:{...process.env,NODE_ENV:'production',DATA_DIR:dir,OPENAI_API_KEY:'mock',GAME_BANK_AUTO_FILL:'false'},stdio:'pipe'});
 run();let bank=JSON.parse(fs.readFileSync(path.join(dir,'game-bank.json')));
 assert.equal(bank.release,BANK_RELEASE);assert.equal(bank.games.length,2);
 assert.equal(bank.games[0].id,`${BANK_RELEASE}-1`);assert.deepEqual(bank.games[1],old);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'history.json'))),history);
 // Consumed easier board must stay consumed when the service restarts.
 bank.games.shift();fs.writeFileSync(path.join(dir,'game-bank.json'),JSON.stringify(bank));run();
 bank=JSON.parse(fs.readFileSync(path.join(dir,'game-bank.json')));
 assert.deepEqual(bank.games,[old]);assert.equal(fs.readFileSync(path.join(dir,'calls'),'utf8'),'1');
});
