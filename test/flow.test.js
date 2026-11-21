const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
process.env.NODE_ENV='test';
const {io:connect}=require('socket.io-client');
const {server,io,rooms,ANSWER_TIME_MS,DAILY_ANSWER_TIME_MS,CLARIFICATION_TIME_MS,CLUE_READ_FAILSAFE_MS,GAME_BANK_TARGET,GAME_BANK_VERSION,JUDGING_DIAGNOSTICS,classifySavedBank,makeRoom,publicRoom,orderPlayersForIntro,openingSelectorId,firstName,validWagerAudio,phraseCorrect,finishClue,finishGame,prepareFinalReveal,advanceFinalReveal,advanceReview,dispose}=require('../server');
const {BOARD_GENERATION_TIMEOUT_MS,FALLBACK_GAME}=require('../src/game');
let url;
test.before(async()=>{await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));url=`http://127.0.0.1:${server.address().port}`;});
test.after(async()=>{for(const room of rooms.values())dispose(room);await new Promise(resolve=>io.close(resolve));});
const client=async()=>{const c=connect(url,{transports:['websocket'],forceNew:true});await new Promise(resolve=>c.once('connect',resolve));return c;};
const pause=ms=>new Promise(r=>setTimeout(r,ms));

test('host, signed contestant, clue, buzz and scoring flow work together',async t=>{
  const room=makeRoom(),host=await client(),player=await client();t.after(()=>{host.disconnect();player.disconnect();dispose(room);});
  await host.emitWithAck('watchRoom',{code:room.code});
  const joined=await player.emitWithAck('joinRoom',{code:room.code,name:'Jason',occupation:'biology professor',location:'London, Ontario',signature:'data:image/png;base64,AAAA',photo:'data:image/jpeg;base64,AAAA'});
  assert.equal(joined.ok,true);assert.equal(room.players[0].photo,'data:image/jpeg;base64,AAAA');
  assert.equal((await player.emitWithAck('startGame',{code:room.code})).ok,true);assert.equal(room.phase,'intro');
  host.emit('introFinished',{code:room.code});await pause(10);assert.equal(room.phase,'categories');
  host.emit('categoriesRead',{code:room.code});await pause(10);assert.equal(room.phase,'board');assert.equal(room.canSelect,false);
  host.emit('selectionPromptRead',{code:room.code});await pause(10);assert.equal(room.canSelect,true);
  player.emit('selectClue',{code:room.code,category:0,row:0});await pause(10);assert.equal(room.phase,'selection');await pause(20);assert.equal(room.phase,'clue');assert.equal(room.clueNeedsReading,true);
  assert.equal(publicRoom(room).game.rounds[0].categories[0].clues[0].response,null);
  host.emit('clueRead',{code:room.code});await pause(10);assert.equal(room.canBuzz,true);assert.equal(room.clueNeedsReading,false);
  player.emit('buzz',{code:room.code});await pause(10);assert.equal(room.buzzedId,player.id);assert.ok(room.answerDeadline-Date.now()<=ANSWER_TIME_MS&&room.answerDeadline-Date.now()>ANSWER_TIME_MS-1000);
  const answer=await player.emitWithAck('submitAnswer',{code:room.code,answer:'What is Toronto?'});
  assert.equal(answer.ok,true);assert.equal(room.players[0].score,200);assert.equal(room.phase,'review');
  assert.equal(publicRoom(room).game.rounds[0].categories[0].clues[0].response,null);
});

test('an underspecified response gets one eight-second clarification without changing the score',async t=>{
  const originalKey=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;const room=makeRoom({testMode:true}),player=await client();t.after(()=>{if(originalKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=originalKey;player.disconnect();dispose(room);});
  const joined=await player.emitWithAck('joinRoom',{code:room.code,name:'Specific Tester',occupation:'teacher',location:'Ottawa',signature:'data:image/png;base64,AAAA',photo:'data:image/jpeg;base64,AAAA'});assert.equal(joined.ok,true);
  room.round=0;room.selected={category:0,row:0};room.game.rounds[0].categories[0].clues[0]={clue:'The largest living land animal belongs to this species.',response:'African elephant',aliases:[]};room.phase='answer';room.buzzedId=player.id;room.answerDeadline=Date.now()+ANSWER_TIME_MS;
  const first=await player.emitWithAck('submitAnswer',{code:room.code,answer:'What is an elephant?'});assert.equal(first.needsMoreSpecific,true);assert.equal(room.phase,'answer');assert.equal(room.clarificationPrompt,true);assert.equal(room.players[0].score,0);assert.ok(room.answerDeadline-Date.now()<=CLARIFICATION_TIME_MS&&room.answerDeadline-Date.now()>CLARIFICATION_TIME_MS-1000);
  const second=await player.emitWithAck('submitAnswer',{code:room.code,answer:'What is an African elephant?'});assert.equal(second.ok,true);assert.equal(room.phase,'review');assert.equal(room.clarificationPrompt,false);assert.equal(room.players[0].score,200);
});

test('remote play advances automatically from one contestant device and fails over on disconnect',async t=>{
  const creator=await client(),created=await creator.emitWithAck('createRoom',{remoteMode:true}),room=rooms.get(created.code);t.after(()=>{creator.disconnect();dispose(room);});
  assert.equal(created.ok,true);assert.equal(room.remoteMode,true);assert.equal(room.displayId,null);
  const first=await creator.emitWithAck('joinRoom',{code:room.code,name:'Remote One',occupation:'teacher',location:'London',signature:'data:image/png;base64,AAAA',photo:'data:image/jpeg;base64,AAAA'});
  assert.equal(first.ok,true);assert.equal(room.remoteControllerId,creator.id);
  const second=await client();t.after(()=>second.disconnect());const joined=await second.emitWithAck('joinRoom',{code:room.code,name:'Remote Two',occupation:'researcher',location:'Ottawa',signature:'data:image/png;base64,BBBB',photo:'data:image/jpeg;base64,BBBB'});
  assert.equal(joined.ok,true);assert.equal((await creator.emitWithAck('startGame',{code:room.code})).ok,true);assert.equal(room.phase,'intro');
  second.emit('introFinished',{code:room.code});await pause(10);assert.equal(room.phase,'intro');
  creator.emit('introFinished',{code:room.code});await pause(10);assert.equal(room.phase,'categories');
  creator.disconnect();await pause(10);assert.equal(room.remoteControllerId,second.id);
  second.emit('categoriesRead',{code:room.code});await pause(10);assert.equal(room.phase,'board');
});

test('a contestant can disconnect and rejoin repeatedly with one stable token',async t=>{
  const room=makeRoom(),first=await client();t.after(()=>{first.disconnect();dispose(room);});
  const joined=await first.emitWithAck('joinRoom',{code:room.code,name:'Reconnect Test',occupation:'teacher',location:'London',signature:'data:image/png;base64,AAAA',photo:'data:image/jpeg;base64,AAAA'});
  assert.equal(joined.ok,true);assert.ok(joined.reconnectToken);room.selectorId=first.id;first.disconnect();await pause(10);
  const second=await client();t.after(()=>second.disconnect());const again=await second.emitWithAck('rejoin',{code:room.code,reconnectToken:joined.reconnectToken,playerId:joined.playerId});
  assert.equal(again.ok,true);assert.equal(again.reconnectToken,joined.reconnectToken);assert.equal(room.selectorId,second.id);assert.equal(room.players[0].score,0);second.disconnect();await pause(10);
  const third=await client();t.after(()=>third.disconnect());const twice=await third.emitWithAck('rejoin',{code:room.code,reconnectToken:joined.reconnectToken,playerId:joined.playerId});
  assert.equal(twice.ok,true);assert.equal(room.players[0].id,third.id);assert.equal(publicRoom(room).players[0].reconnectToken,undefined);
});

test('correct response is exposed only after a clue ends without a correct answer',()=>{
  const room=makeRoom();room.round=0;room.selected={category:0,row:0};room.phase='review';room.lastJudgment={playerId:null,correct:false,revealCorrect:true,timedOut:false};
  assert.equal(publicRoom(room).game.rounds[0].categories[0].clues[0].response,'Toronto');room.lastJudgment.revealCorrect=false;
  assert.equal(publicRoom(room).game.rounds[0].categories[0].clues[0].response,null);dispose(room);
});

test('an incorrect response reopens buzzing without asking the display to reread the clue',()=>{
  const room=makeRoom();room.round=0;room.selected={category:0,row:0};room.phase='review';room.players=[{id:'wrong',name:'Wrong',score:0},{id:'next',name:'Next',score:0}];room.lastJudgment={playerId:'wrong',correct:false,revealCorrect:false,timedOut:false};
  advanceReview(room);assert.equal(room.phase,'clue');assert.equal(room.canBuzz,true);assert.equal(room.clueNeedsReading,false);dispose(room);
});

test('a missed narration completion signal cannot leave phones on WAIT forever',async()=>{
  const room=makeRoom();room.round=0;room.selected={category:0,row:0};room.phase='selection';room.players=[{id:'p',name:'Player',score:0}];
  room.used=[{round:0,category:0,row:0}];require('../server').beginSelectedClue(room);assert.equal(room.clueNeedsReading,true);
  await pause(CLUE_READ_FAILSAFE_MS+30);assert.equal(room.canBuzz,true);assert.equal(room.clueNeedsReading,false);dispose(room);
});

test('the last remaining board clue is selected automatically after the host announcement',async t=>{
  const room=makeRoom(),host=await client();t.after(()=>{host.disconnect();dispose(room);});await host.emitWithAck('watchRoom',{code:room.code});
  room.round=0;room.phase='review';room.selectorId='p';room.players=[{id:'p',name:'Player',score:0}];room.used=[];
  for(let category=0;category<6;category++)for(let row=0;row<5;row++)if(category!==5||row!==4)room.used.push({round:0,category,row});
  finishClue(room);assert.equal(room.phase,'selection');assert.equal(room.automaticFinalClue,true);assert.deepEqual(room.selected,{category:5,row:4});
  host.emit('finalBoardCluePromptRead',{code:room.code});await pause(10);assert.equal(room.phase,'clue');assert.equal(room.clueNeedsReading,true);
});

test('test games reuse old boards without changing champion history',async()=>{
  const before=await (await fetch(`${url}/api/history`)).json(),room=makeRoom({testMode:true});assert.equal(room.testMode,true);assert.equal(room.generated,false);assert.equal(room.generating,false);
  room.players=[{id:'tester',name:'Tester',key:'tester',score:2400}];await finishGame(room);const after=await (await fetch(`${url}/api/history`)).json();
  assert.deepEqual(after,before);assert.match(room.message,/No results were saved/);dispose(room);
});

test('Final-only test skips directly to wagers with realistic scores',async t=>{
  const final={category:'LANDMARKS',clue:'This Paris landmark opened in 1889.',response:'Eiffel Tower',aliases:['the Eiffel Tower']};
  const room=makeRoom({finalOnly:true,finalClue:final}),host=await client(),player=await client();t.after(()=>{host.disconnect();player.disconnect();dispose(room);});
  await host.emitWithAck('watchRoom',{code:room.code});
  room.players=[{id:player.id,name:'Tester',key:'tester',score:0,finalWager:null,finalAnswer:null,finalCorrect:null}];
  assert.equal(room.finalOnly,true);assert.equal(room.testMode,true);assert.deepEqual(room.game.final,final);
  assert.equal((await player.emitWithAck('startGame',{code:room.code})).ok,true);assert.equal(room.phase,'final_wager');assert.equal(room.players[0].score,12400);assert.equal(room.canFinalWager,false);
  assert.equal((await player.emitWithAck('finalWager',{code:room.code,wager:1000})).ok,false);
  host.emit('finalWagerPromptRead',{code:room.code});await pause(10);assert.equal(room.canFinalWager,true);
  assert.equal((await player.emitWithAck('finalWager',{code:room.code,wager:1000})).ok,true);assert.equal(room.phase,'final_clue');
  host.emit('clueRead',{code:room.code});await pause(10);assert.equal(room.phase,'final_answer');const deadline=room.answerDeadline;
  assert.equal((await player.emitWithAck('finalAnswer',{code:room.code,answer:'What is the Eiffel Tower?'})).ok,true);assert.equal(room.phase,'final_answer');assert.equal(room.answerDeadline,deadline);
});

test('responses must use Jeopardy question phrasing',()=>{
  assert.equal(ANSWER_TIME_MS,15000);assert.equal(DAILY_ANSWER_TIME_MS,15000);assert.equal(CLARIFICATION_TIME_MS,8000);
  assert.equal(GAME_BANK_TARGET,1);assert.equal(GAME_BANK_VERSION,3);
  assert.equal(phraseCorrect('What is Toronto?'),true);
  assert.equal(phraseCorrect('Who was Marie Curie?'),true);
  assert.equal(phraseCorrect('Toronto'),false);
});

test('game-bank status exposes live ready and target counts',async()=>{
  const response=await fetch(`${url}/api/game-bank`),bank=await response.json();
  assert.equal(response.ok,true);
  assert.equal(typeof bank.ready,'number');
  assert.equal(bank.target,GAME_BANK_TARGET);
  assert.equal(typeof bank.generating,'boolean');
  assert.equal(bank.autoFill,false);
  assert.equal(typeof bank.repairing,'boolean');
  assert.equal(typeof bank.repairQueued,'number');
  assert.equal(typeof bank.buildCompleted,'number');
  assert.equal(bank.buildTotal,13);
  assert.equal(typeof bank.playableNow,'boolean');
  assert.equal(BOARD_GENERATION_TIMEOUT_MS,600000);
});

test('saved banks keep valid boards and queue only affected boards for targeted repair',()=>{
  const affected=structuredClone(FALLBACK_GAME);affected.rounds[0].categories[0].name='OCEAN GIANTS';affected.rounds[1].categories[0].name='ANIMAL GIANTS';
  const migrated=classifySavedBank([FALLBACK_GAME,affected],[]);
  assert.equal(migrated.ready.length,1);assert.equal(migrated.ready[0],FALLBACK_GAME);
  assert.equal(migrated.repairQueue.length,1);assert.equal(migrated.repairQueue[0],affected);
});

test('landing screen shows and refreshes game-board availability',()=>{
  const client=fs.readFileSync(require.resolve('../public/app.js'),'utf8');
  assert.match(client,/id="bankStatus">Checking available game boards/);
  assert.match(client,/fetch\('\/api\/game-bank',\{cache:'no-store'\}\)/);
  assert.match(client,/setInterval\(refreshBankStatus,10000\)/);
  assert.match(client,/building part \$\{bank\.buildCompleted\+1\} of \$\{bank\.buildTotal\}/);
  assert.match(client,/repairing \$\{bank\.repairQueued\} saved board/);
  assert.match(client,/host\.disabled=!playable/);
  assert.match(client,/id="remote">Remote Play/);
  assert.match(client,/remote\.disabled=!playable/);
  assert.match(client,/remoteMode/);
  assert.match(client,/id="testJudging">Run Judging Check/);
  assert.match(client,/fetch\('\/api\/judging-diagnostics'/);
  assert.equal(JUDGING_DIAGNOSTICS.length,12);
});

test('the returning champion is ordered last for introductions',()=>{
  const players=[{id:'champ',key:'returning'},{id:'first',key:'first'},{id:'second',key:'second'}];
  assert.deepEqual(orderPlayersForIntro(players,'returning').map(player=>player.id),['first','second','champ']);
});

test('the returning champion controls the first Jeopardy selection',()=>{
  const players=[{id:'first',key:'first'},{id:'champ',key:'returning'},{id:'third',key:'third'}];
  assert.equal(openingSelectorId(players,'returning'),'champ');
  assert.equal(openingSelectorId(players,'missing'),'first');
});

test('round breaks do not announce the next round and contestant intros use soft looping music',()=>{
  const client=fs.readFileSync(require.resolve('../public/app.js'),'utf8');
  assert.doesNotMatch(client,/Double Jeopardy is coming up/);
  assert.match(client,/INTRO_THEME_SRC='data:audio\/mpeg;base64,/);
  assert.match(client,/audio\.loop=true;audio\.volume=\.13/);
  assert.match(client,/startIntroTheme\(\)/);
  assert.match(client,/stopIntroTheme\(introTheme\)/);
});

test('Trebek introduction uses the corrected contestant and host cue points',()=>{
  const client=fs.readFileSync(require.resolve('../public/app.js'),'utf8');
  assert.match(client,/alex-introduction-web\.mp3',contestants:11\.7,host:36\.8,end:45\.3/);
});

test('TV presentation includes returning champion chyron, clue category, and final-clue announcement',()=>{
  const client=fs.readFileSync(require.resolve('../public/app.js'),'utf8'),styles=fs.readFileSync(require.resolve('../public/styles.css'),'utf8');
  assert.match(client,/champion-chyron/);assert.match(client,/championStats\.streak/);assert.match(client,/championStats\.earnings/);
  assert.match(client,/introOrder/);assert.match(client,/insertAdjacentHTML\('beforeend'/);assert.match(client,/await speak\(introSentence\(p\),'announcer'\);if\(p\.championStats\)/);
  assert.match(client,/intro-player-frame/);assert.match(client,/intro-player-photo/);assert.match(client,/intro-signature/);
  assert.match(client,/class="clue-category"/);assert.match(client,/And now, the final clue\./);assert.match(styles,/\.clue-category/);
});

test('the client narrates and displays the clarification window',()=>{
  const client=fs.readFileSync(require.resolve('../public/app.js'),'utf8');
  assert.match(client,/CLARIFICATION_TIME_MS=8000/);assert.match(client,/Can you be more specific\?/);assert.match(client,/Be more specific/);assert.match(client,/id="countdown">8\.0/);
});

test('client keeps its reconnect token current after joining and rejoining',()=>{
  const client=fs.readFileSync(require.resolve('../public/app.js'),'utf8');
  assert.match(client,/let saved=/);assert.match(client,/function saveSession\(playerId,reconnectToken\)/);
  assert.match(client,/reconnectToken:saved\?\.reconnectToken/);assert.match(client,/saveSession\(r\.playerId,r\.reconnectToken\)/);
});

test('the uploaded timeout buzzer is used for both no-buzz and timed-out reviews',()=>{
  const client=fs.readFileSync(require.resolve('../public/app.js'),'utf8');
  assert.match(client,/playDataAudio\('\/assets\/timeout-buzzer\.mp3'\)/);
  assert.match(client,/else\{await playTimeoutBuzzer\(\);line='No one rang in\.'/);
  assert.ok(fs.statSync(require.resolve('../public/assets/timeout-buzzer.mp3')).size>1000);
});

test('game narration uses first names and accepts mobile Daily Double audio formats',()=>{
  assert.equal(firstName({name:'Jason Brown'}),'Jason');
  assert.equal(validWagerAudio('data:audio/mp4;base64,AAAA'),true);
  assert.equal(validWagerAudio('data:audio/webm;codecs=opus;base64,AAAA'),true);
  assert.equal(validWagerAudio('data:text/plain;base64,AAAA'),false);
});

test('private Final Jeopardy values expose only completion status',()=>{
  const room=makeRoom();room.phase='final_wager';room.players=[{id:'p',name:'Pat',key:'pat',occupation:'teacher',location:'Ottawa',signature:'data:image/png;base64,AAAA',photo:'data:image/jpeg;base64,AAAA',score:1200,preFinalScore:1200,finalWager:800,finalAnswer:'Banting',finalCorrect:null}];
  const visible=publicRoom(room).players[0];assert.equal(visible.finalWager,null);assert.equal(visible.finalAnswer,null);assert.equal(visible.hasFinalWager,true);assert.equal(visible.hasFinalAnswer,true);dispose(room);
});

test('Final Jeopardy reveals low score first and applies wagers only when revealed',()=>{
  const room=makeRoom();room.phase='final_reveal';room.players=[
    {id:'high',name:'High',key:'high',score:5000,preFinalScore:5000,finalWager:2000,finalAnswer:'What is A?',finalCorrect:true},
    {id:'low',name:'Low',key:'low',score:1000,preFinalScore:1000,finalWager:600,finalAnswer:'What is B?',finalCorrect:false},
    {id:'mid',name:'Mid',key:'mid',score:3000,preFinalScore:3000,finalWager:1000,finalAnswer:'What is C?',finalCorrect:true}
  ];room.finalOrder=['low','mid','high'];room.finalRevealIndex=0;room.finalRevealStep='ask_response';
  assert.equal(publicRoom(room).activeFinalId,'low');assert.equal(publicRoom(room).players[1].finalAnswer,null);
  advanceFinalReveal(room);assert.equal(room.finalRevealStep,'show_response');assert.equal(publicRoom(room).players[1].finalAnswer,'What is B?');assert.equal(room.players[1].score,1000);
  advanceFinalReveal(room);assert.equal(room.finalRevealStep,'ask_wager');assert.equal(room.players[1].score,1000);
  advanceFinalReveal(room);assert.equal(room.finalRevealStep,'show_wager');assert.equal(room.players[1].score,400);assert.equal(publicRoom(room).players[1].finalWager,600);
  advanceFinalReveal(room);assert.equal(room.finalRevealIndex,1);assert.equal(publicRoom(room).activeFinalId,'mid');dispose(room);
});

test('an unanswered Final Jeopardy response remains visually blank',async()=>{
  const room=makeRoom();room.phase='final_answer';room.players=[{id:'blank',name:'Blank',key:'blank',score:2000,preFinalScore:2000,finalWager:500,finalAnswer:null,finalCorrect:null}];
  await prepareFinalReveal(room);assert.equal(room.players[0].finalAnswer,'');advanceFinalReveal(room);assert.equal(publicRoom(room).players[0].finalAnswer,'');dispose(room);
});

test('Final Jeopardy reveals the correct response aloud when everyone misses',()=>{
  const room=makeRoom();room.phase='final_reveal';room.players=[{id:'only',name:'Only',key:'only',score:1000,preFinalScore:1000,finalWager:500,finalAnswer:'Wrong',finalCorrect:false}];room.finalOrder=['only'];room.finalRevealIndex=0;room.finalRevealStep='show_wager';
  advanceFinalReveal(room);assert.equal(room.phase,'final_correct_answer');assert.equal(publicRoom(room).game.final.response,room.game.final.response);dispose(room);
});

test('retired pilot cannot be selected in either play mode',async t=>{
  const beforeHistory=await (await fetch(`${url}/api/history`)).json();
  for(const remoteMode of [false,true]){
    const creator=await client();t.after(()=>creator.disconnect());
    const result=await creator.emitWithAck('createRoom',{boardId:'new-style-pilot-2026-11',remoteMode});
    assert.equal(result.ok,false);
  }
  assert.deepEqual(await (await fetch(`${url}/api/history`)).json(),beforeHistory);
});

test('socket buzz penalty survives arming; second player wins and duplicate read does not reopen',async t=>{
 const room=makeRoom({testMode:true}),host=await client(),a=await client(),b=await client();t.after(()=>{host.disconnect();a.disconnect();b.disconnect();dispose(room);});
 await host.emitWithAck('watchRoom',{code:room.code});
 for(const [c,name] of [[a,'Early'],[b,'Ready']])assert.equal((await c.emitWithAck('joinRoom',{code:room.code,name,occupation:'teacher',location:'Toronto',signature:'data:image/png;base64,AAAA',photo:'data:image/jpeg;base64,AAAA'})).ok,true);
 room.selected={category:0,row:0};room.phase='clue';room.canBuzz=false;room.clueNeedsReading=true;host.emit('clueRead',{code:room.code,clueKey:'99:0:0'});await pause(10);assert.equal(room.canBuzz,false);
 assert.equal((await a.emitWithAck('buzz',{code:room.code})).reason,'early');
 host.emit('clueRead',{code:room.code});await pause(10);
 assert.equal((await a.emitWithAck('buzz',{code:room.code})).reason,'locked');
 assert.equal((await b.emitWithAck('buzz',{code:room.code})).ok,true);
 assert.equal(room.buzzedId,b.id);assert.equal((await a.emitWithAck('buzz',{code:room.code})).ok,false);
 assert.equal(publicRoom(room).buzzerLockouts,undefined);
 // Re-armed wrong-answer window cannot be prolonged by duplicate completion signals.
 room.phase='review';room.lastJudgment={playerId:b.id,correct:false};advanceReview(room);const deadline=room.advanceAt;
 host.emit('clueRead',{code:room.code});await pause(10);assert.equal(room.advanceAt,deadline);assert.equal(room.clueNeedsReading,false);
 assert.equal((await a.emitWithAck('buzz',{code:room.code,clueKey:'99:0:0'})).reason,'stale');
});

test('Final question-form reminder preserves the answer window, wager and retry',async t=>{
 const room=makeRoom({testMode:true}),player=await client();t.after(()=>{player.disconnect();dispose(room);});await player.emitWithAck('joinRoom',{code:room.code,name:'Question Test',occupation:'teacher',location:'Toronto',signature:'data:image/png;base64,AAAA',photo:'data:image/jpeg;base64,AAAA'});
 const p=room.players[0];p.score=1500;p.finalWager=500;room.phase='final_answer';room.answerDeadline=Date.now()+30000;const deadline=room.answerDeadline;
 const invalid=await player.emitWithAck('finalAnswer',{code:room.code,answer:'Marie Curie'});assert.equal(invalid.ok,false);assert.match(invalid.error,/Who is/);assert.equal(p.finalAnswer,null);assert.equal(p.finalWager,500);assert.equal(room.answerDeadline,deadline);
 assert.equal((await player.emitWithAck('finalAnswer',{code:room.code,answer:'Who is Marie Curie?'})).ok,true);assert.equal(p.finalAnswer,'Who is Marie Curie?');assert.equal(room.answerDeadline,deadline);
 assert.equal(publicRoom(room).responsePrefixes,undefined);
});

