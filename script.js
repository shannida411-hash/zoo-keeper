'use strict';

(() => {
  const WIDTH = 960;
  const HEIGHT = 640;
  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');
  const $ = (id) => document.getElementById(id);
  const ui = {
    level: $('levelLabel'),
    score: $('scoreValue'),
    target: $('targetValue'),
    timer: $('timerValue'),
    flow: $('flowFill'),
    habitat: $('habitatStatus'),
    hint: $('contextHint'),
    menu: $('menuOverlay'),
    message: $('messageOverlay'),
    messageIcon: $('messageIcon'),
    messageEyebrow: $('messageEyebrow'),
    messageTitle: $('messageTitle'),
    messageText: $('messageText'),
    summary: $('summaryGrid'),
    continue: $('continueButton'),
    toast: $('toast')
  };

  const LEVELS = {
    1: { name: 'FIRST DAY', target: 500, timer: null, decay: .34, cleanDecay: .26, spawn: 9, pens: 2 },
    2: { name: 'BUSY PATHS', target: 900, timer: 90, decay: .65, cleanDecay: .48, spawn: 6.7, pens: 2 },
    3: { name: 'WILD MIX', target: 1200, timer: 105, decay: .76, cleanDecay: .57, spawn: 6.2, pens: 3 },
    4: { name: 'PEAK HOUR', target: 1600, timer: 120, decay: .84, cleanDecay: .62, spawn: 5.7, pens: 3 }
  };

  const PEN_LAYOUT = [
    { x: 54, y: 112, w: 258, h: 154, name: 'Savannah', animal: 'Giraffe', emoji: '🦒', diet: 'greens', view: { x: 337, y: 190 } },
    { x: 54, y: 376, w: 258, h: 154, name: 'Jungle', animal: 'Lion', emoji: '🦁', diet: 'meat', view: { x: 337, y: 451 } },
    { x: 651, y: 108, w: 255, h: 154, name: 'Grasslands', animal: 'Zebra', emoji: '🦓', diet: 'greens', view: { x: 638, y: 281 } }
  ];

  const keys = Object.create(null);
  const pointerKeys = new Set();
  let game = { state: 'MENU', selectedLevel: 1, pens: [], visitors: [], blockers: [], spills: [], particles: [], popups: [], elapsed: 0 };
  let previousTime = 0;
  let uiClock = 0;
  let toastTimeout = 0;
  let audioContext = null;
  let lastWrongDietToast = 0;

  function makePen(layout, index) {
    return { ...layout, id: `pen-${index}`, food: 82, clean: 86, fence: 0, fenceTime: 0, checked: false };
  }

  function startLevel(level) {
    const config = LEVELS[level];
    game = {
      state: 'LEVEL_INTRO',
      selectedLevel: level,
      level,
      config,
      score: 0,
      elapsed: 0,
      remaining: config.timer,
      introTime: 1.6,
      player: { x: 480, y: 566, vx: 0, vy: 0, radius: 11, facing: 1, carry: null, hitFlash: 0 },
      pens: PEN_LAYOUT.slice(0, config.pens).map(makePen),
      visitors: [],
      blockers: [],
      spills: [],
      particles: [],
      popups: [],
      flow: 0,
      spawnClock: 2,
      waveClock: 30,
      rushAlert: 0,
      fenceClock: level >= 3 ? (level === 4 ? 35 : 17) : Infinity,
      blockerClock: 4,
      action: null,
      interact: false,
      congestionClock: 0,
      warningClock: 0,
      toastClock: 0,
      inspector: level === 4 ? { x: 455, y: 330, waypoint: 0, checkClock: 2, checkedPens: new Set() } : null,
      summary: { feed: 0, clean: 0, flow: 0, repair: 0 }
    };
    ui.menu.classList.add('hidden');
    ui.message.classList.add('hidden');
    ui.continue.textContent = level < 4 ? 'Next level' : 'Play again';
    setToast(`Level ${String(level).padStart(2, '0')} · ${config.name.toLowerCase()}`, 1800);
    updateHud(true);
    playSound('start');
  }

  function resetToMenu() {
    game = { state: 'MENU', selectedLevel: game.selectedLevel || 1, pens: [], visitors: [], blockers: [], spills: [], particles: [], popups: [], elapsed: 0 };
    ui.menu.classList.remove('hidden');
    ui.message.classList.add('hidden');
    ui.hint.textContent = 'Choose a level to begin';
    updateHud(true);
  }

  function setToast(message, duration) {
    ui.toast.textContent = message;
    ui.toast.classList.add('visible');
    toastTimeout = duration || 1500;
  }

  function playSound(type) {
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      if (!audioContext) audioContext = new Audio();
      if (audioContext.state === 'suspended') audioContext.resume();
      const now = audioContext.currentTime;
      const notes = {
        pickup: [620, .08], feed: [790, .14], clean: [500, .12], alert: [260, .22],
        win: [880, .28], lose: [180, .35], start: [440, .13], repair: [660, .16], flow: [570, .13]
      };
      const [frequency, duration] = notes[type] || notes.pickup;
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = type === 'alert' || type === 'lose' ? 'triangle' : 'sine';
      oscillator.frequency.setValueAtTime(frequency, now);
      if (type === 'win') oscillator.frequency.exponentialRampToValueAtTime(1160, now + duration);
      if (type === 'lose' || type === 'alert') oscillator.frequency.exponentialRampToValueAtTime(frequency * .55, now + duration);
      gain.gain.setValueAtTime(.0001, now);
      gain.gain.exponentialRampToValueAtTime(.11, now + .015);
      gain.gain.exponentialRampToValueAtTime(.0001, now + duration);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start(now);
      oscillator.stop(now + duration + .02);
    } catch (error) {
      console.warn('Audio playback was unavailable.', error);
    }
  }

  function addPopup(x, y, text, color) {
    game.popups.push({ x, y, text, color: color || '#eff5d7', life: 1.15, maxLife: 1.15 });
  }

  function addParticles(x, y, kind, count) {
    const colors = kind === 'clean' ? ['#d3ef9b', '#a8d7bd', '#f4e3a9'] :
      kind === 'feed' ? ['#ffe19b', '#d4ef9b', '#f1a9a0'] :
        kind === 'stress' ? ['#ef8a7b', '#f4c46e'] : ['#b2d8be', '#d3ef9b'];
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 25 + Math.random() * 65;
      game.particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 28,
        life: .45 + Math.random() * .55, maxLife: .9, color: colors[i % colors.length],
        size: 2 + Math.random() * 3, glyph: kind === 'feed' && i % 3 === 0 ? '♥' : ''
      });
    }
  }

  function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function rectContainsCircle(rect, x, y, radius) {
    const closestX = Math.max(rect.x, Math.min(x, rect.x + rect.w));
    const closestY = Math.max(rect.y, Math.min(y, rect.y + rect.h));
    return Math.hypot(x - closestX, y - closestY) < radius;
  }

  function movePlayer(dx, dy) {
    const player = game.player;
    const oldX = player.x;
    const oldY = player.y;
    player.x += dx;
    if (game.pens.some((pen) => rectContainsCircle(pen, player.x, player.y, player.radius))) player.x = oldX;
    player.y += dy;
    if (game.pens.some((pen) => rectContainsCircle(pen, player.x, player.y, player.radius))) player.y = oldY;
    player.x = Math.max(20, Math.min(WIDTH - 20, player.x));
    player.y = Math.max(35, Math.min(HEIGHT - 18, player.y));
  }

  function stationTargets() {
    if (game.level < 3) return [{ key: 'food', kind: 'supply', x: 791, y: 388, item: 'food', label: 'Food shed' }];
    return [
      { key: 'greens', kind: 'supply', x: 795, y: 370, item: 'greens', label: 'Herbivore greens' },
      { key: 'meat', kind: 'supply', x: 795, y: 446, item: 'meat', label: 'Carnivore meat' }
    ];
  }

  function findTarget() {
    if (!game.player) return null;
    const candidates = stationTargets().concat(game.pens.map((pen) => ({
      key: pen.id, kind: 'pen', x: pen.view.x, y: pen.view.y, pen, label: pen.name
    })));
    candidates.push({ key: 'booth', kind: 'booth', x: 482, y: 562, label: 'Visitor guide booth' });
    game.spills.forEach((spill) => candidates.push({ key: spill.id, kind: 'spill', x: spill.x, y: spill.y, spill, label: 'Water spill' }));
    let best = null;
    for (const candidate of candidates) {
      const d = distance(game.player, candidate);
      if (d < 69 && (!best || d < best.distance)) best = { ...candidate, distance: d };
    }
    return best;
  }

  function currentTask(target) {
    if (!target) return null;
    if (target.kind === 'supply') {
      if (game.player.carry) return { label: 'Your hands are full', duration: .3, blocked: true };
      const names = { food: 'food crate', greens: 'herbivore greens', meat: 'carnivore meat' };
      return { label: `Pick up ${names[target.item]}`, duration: .2, action: 'pickup' };
    }
    if (target.kind === 'pen') {
      const pen = target.pen;
      if (pen.fence > 0) return { label: 'Repair the damaged fence', duration: 1.35, action: 'repair' };
      const correct = game.player.carry && (game.level < 3 || game.player.carry === pen.diet);
      if (correct && pen.food < 96) return { label: `Feed the ${pen.animal.toLowerCase()}`, duration: .55, action: 'feed' };
      if (game.player.carry && game.level >= 3 && !correct) return { label: `${pen.animal} need ${pen.diet}`, duration: .45, action: 'wrong' };
      return { label: `Clean the ${pen.name.toLowerCase()} habitat`, duration: 1.5, action: 'clean' };
    }
    if (target.kind === 'booth') {
      if (game.flow < 4) return { label: 'Visitor flow is looking good', duration: .25, blocked: true };
      return { label: 'Guide visitors to the exit', duration: .8, action: 'flow' };
    }
    return { label: 'Mop up the water spill', duration: 1, action: 'spill' };
  }

  function completeTask(target, task) {
    if (task.blocked) {
      if (target.kind === 'supply') setToast('Deliver your item before picking up another.', 1400);
      return;
    }
    if (task.action === 'pickup') {
      game.player.carry = target.item;
      addParticles(target.x, target.y, 'pickup', 7);
      addPopup(target.x, target.y - 20, 'Ready!', '#d3ef9b');
      setToast(target.item === 'food' ? 'Food crate picked up' : `${target.item === 'greens' ? 'Fresh greens' : 'Meat crate'} picked up`, 1200);
      playSound('pickup');
    } else if (task.action === 'feed') {
      const pen = target.pen;
      pen.food = Math.min(100, pen.food + 48);
      game.player.carry = null;
      game.score += 55;
      game.summary.feed += 1;
      game.flow = Math.max(0, game.flow - 3);
      addPopup(pen.view.x, pen.y - 34, '+55', '#d3ef9b');
      addParticles(pen.x + pen.w / 2, pen.y + pen.h / 2, 'feed', 12);
      playSound('feed');
      setToast(`${pen.animal} fed and happy!`, 1300);
    } else if (task.action === 'clean') {
      const pen = target.pen;
      pen.clean = Math.min(100, pen.clean + 52);
      game.score += 35;
      game.summary.clean += 1;
      addPopup(pen.view.x, pen.y - 34, '+35', '#c4e7d2');
      addParticles(pen.view.x, pen.view.y, 'clean', 12);
      playSound('clean');
      setToast(`${pen.name} habitat sparkling!`, 1300);
    } else if (task.action === 'wrong') {
      game.player.hitFlash = .35;
      addPopup(target.x, target.y - 25, `Needs ${target.pen.diet}`, '#ffc77b');
      setToast(`Wrong food for the ${target.pen.animal.toLowerCase()}!`, 1300);
      playSound('alert');
    } else if (task.action === 'repair') {
      const pen = target.pen;
      pen.fence = 0;
      pen.fenceTime = 0;
      pen.clean = Math.min(100, pen.clean + 12);
      game.score += 45;
      game.summary.repair += 1;
      addPopup(pen.view.x, pen.y - 34, '+45', '#d3ef9b');
      addParticles(pen.view.x, pen.view.y, 'clean', 13);
      playSound('repair');
      setToast('Fence repaired. Everyone is safe!', 1500);
    } else if (task.action === 'flow') {
      const before = game.flow;
      game.flow = Math.max(0, game.flow - 28);
      game.score += 20;
      game.summary.flow += 1;
      game.visitors = game.visitors.filter((visitor) => visitor.state !== 'entering').slice(0, Math.max(2, Math.floor(game.visitors.length * .62)));
      addPopup(482, 535, `Flow -${Math.round(before - game.flow)}%`, '#c4e7d2');
      addParticles(482, 550, 'clean', 10);
      playSound('flow');
      setToast('Visitors guided safely to the exit.', 1300);
    } else if (task.action === 'spill') {
      game.spills = game.spills.filter((spill) => spill.id !== target.spill.id);
      game.score += 15;
      addPopup(target.x, target.y - 14, '+15', '#c4e7d2');
      addParticles(target.x, target.y, 'clean', 9);
      playSound('clean');
      setToast('Path dried and safe!', 1100);
    }
  }

  function updateInteraction(dt) {
    const target = findTarget();
    const task = currentTask(target);
    game.nearbyTarget = target;
    game.taskLabel = task ? task.label : '';
    if (!target || !game.interact || !task || task.blocked) {
      game.action = null;
      return;
    }
    if (!game.action || game.action.key !== target.key || game.action.action !== task.action) {
      game.action = { key: target.key, action: task.action, progress: 0, duration: task.duration, target };
    }
    game.action.progress += dt;
    game.action.target = target;
    if (task.action === 'wrong' && game.elapsed - lastWrongDietToast > 1.8) {
      lastWrongDietToast = game.elapsed;
      setToast(`This pen needs ${target.pen.diet}.`, 1100);
    }
    if (game.action.progress >= game.action.duration) {
      completeTask(target, task);
      game.action = null;
    }
  }

  function spawnVisitor() {
    const pen = game.pens[Math.floor(Math.random() * game.pens.length)];
    game.visitors.push({
      x: 480 + (Math.random() - .5) * 28, y: 610 + Math.random() * 18,
      target: pen.id, state: 'entering', phase: 0, visitTime: 5 + Math.random() * 5,
      speed: 36 + Math.random() * 13, color: ['#e7aa7f', '#dfc99e', '#bc90b1', '#8eb8c7'][Math.floor(Math.random() * 4)],
      shirt: ['#dc8977', '#8ac5a5', '#e4c66e', '#849fd0'][Math.floor(Math.random() * 4)]
    });
  }

  function visitorRoute(visitor) {
    const pen = game.pens.find((entry) => entry.id === visitor.target) || game.pens[0];
    if (visitor.state === 'entering') return [{ x: 480, y: 340 }, pen.view];
    if (visitor.state === 'leaving') return [{ x: 480, y: 340 }, { x: 480, y: 610 }];
    return [];
  }

  function updateVisitors(dt) {
    game.spawnClock -= dt;
    if (game.spawnClock <= 0) {
      if (game.visitors.length < (game.level === 1 ? 8 : 13)) spawnVisitor();
      else game.flow = Math.min(100, game.flow + 2.4);
      game.spawnClock = game.config.spawn * (.82 + Math.random() * .38);
    }
    for (let i = game.visitors.length - 1; i >= 0; i -= 1) {
      const visitor = game.visitors[i];
      if (visitor.state === 'viewing') {
        visitor.visitTime -= dt;
        if (visitor.visitTime <= 0) {
          visitor.state = 'leaving';
          visitor.phase = 0;
        }
        continue;
      }
      const route = visitorRoute(visitor);
      const point = route[visitor.phase];
      if (!point) {
        if (visitor.state === 'leaving') game.visitors.splice(i, 1);
        else visitor.state = 'viewing';
        continue;
      }
      const dx = point.x - visitor.x;
      const dy = point.y - visitor.y;
      const d = Math.hypot(dx, dy);
      if (d < 5) {
        visitor.phase += 1;
        if (visitor.phase >= route.length && visitor.state === 'entering') visitor.state = 'viewing';
      } else {
        const step = Math.min(d, visitor.speed * dt);
        visitor.x += dx / d * step;
        visitor.y += dy / d * step;
      }
    }

    const active = game.visitors.length;
    const crowdedPens = game.pens.filter((pen) => game.visitors.filter((visitor) => visitor.target === pen.id && visitor.state === 'viewing').length >= 3).length;
    const flowRate = active > 9 ? 4.8 : active > 6 ? 2.4 : active < 3 ? -1.6 : .1;
    game.flow = Math.max(0, Math.min(100, game.flow + flowRate * dt + crowdedPens * .32 * dt));
    if (game.flow >= 100) {
      endGame(false, 'The paths became too crowded. Guide visitors at the booth to keep the zoo moving.');
    } else if (game.flow >= 40 && game.elapsed - game.warningClock > 8) {
      game.warningClock = game.elapsed;
      setToast(game.flow >= 70 ? 'Crowds building! Visit the guide booth.' : 'Visitor flow is getting busy.', 1600);
      if (game.flow >= 70) playSound('alert');
    }
  }

  function addBlocker() {
    if (game.level < 2) return;
    const group = game.level >= 3;
    game.blockers.push({
      x: 430 + Math.random() * 100, y: 315 + Math.random() * 35,
      direction: Math.random() < .5 ? 1 : -1,
      speed: 27 + Math.random() * 10,
      group,
      color: group ? '#dba36b' : '#c78f8e',
      hitCooldown: 0
    });
  }

  function updateBlockers(dt) {
    if (game.level < 2) return;
    game.blockerClock -= dt;
    if (game.blockerClock <= 0 && game.blockers.length < (game.level >= 3 ? 3 : 2)) {
      addBlocker();
      game.blockerClock = game.level >= 4 ? 8 : 12;
    }
    game.blockers.forEach((blocker) => {
      blocker.x += blocker.direction * blocker.speed * dt;
      blocker.hitCooldown = Math.max(0, blocker.hitCooldown - dt);
      if (blocker.x > 640) blocker.direction = -1;
      if (blocker.x < 330) blocker.direction = 1;
      const hit = distance(game.player, blocker);
      if (hit < (blocker.group ? 34 : 24) && blocker.hitCooldown <= 0) {
        game.player.x += blocker.direction * 23;
        game.player.y += game.player.y < blocker.y ? -11 : 11;
        game.player.hitFlash = .32;
        game.flow = Math.min(100, game.flow + 4);
        blocker.hitCooldown = .8;
        setToast('Easy there! Give the group some room.', 1000);
      }
    });
  }

  function spawnSpill() {
    const spots = [{ x: 580, y: 326 }, { x: 560, y: 530 }, { x: 380, y: 323 }, { x: 610, y: 350 }];
    const spot = spots[Math.floor(Math.random() * spots.length)];
    game.spills.push({ ...spot, id: `spill-${game.elapsed.toFixed(2)}`, life: 16 });
    setToast('Water spill on the path! Mop it up.', 1500);
    playSound('alert');
  }

  function updateHazards(dt) {
    if (game.level >= 3) {
      game.spills.forEach((spill) => { spill.life -= dt; });
      game.spills = game.spills.filter((spill) => spill.life > 0);
      if (!game.spillClock) game.spillClock = 24;
      game.spillClock -= dt;
      if (game.spillClock <= 0 && game.spills.length < 2) {
        spawnSpill();
        game.spillClock = 27 + Math.random() * 12;
      }
      game.pens.forEach((pen) => {
        if (pen.fence > 0) {
          pen.fenceTime -= dt;
          if (pen.fenceTime <= 0) endGame(false, `The ${pen.name.toLowerCase()} fence was not repaired in time.`);
        }
      });
    }
    if (game.level >= 3) {
      game.fenceClock -= dt;
      if (game.fenceClock <= 0 && !game.pens.some((pen) => pen.fence > 0)) {
        const pen = game.pens[Math.floor(Math.random() * game.pens.length)];
        pen.fence = 1;
        pen.fenceTime = 12;
        game.fenceClock = 34 + Math.random() * 14;
        setToast(`Fence damage at ${pen.name}! Repair it within 12 seconds.`, 2200);
        playSound('alert');
      }
    }
  }

  const INSPECTOR_ROUTE = [
    { x: 480, y: 320 }, { x: 337, y: 190 }, { x: 337, y: 451 },
    { x: 638, y: 280 }, { x: 480, y: 565 }
  ];

  function updateInspector(dt) {
    if (!game.inspector) return;
    const inspector = game.inspector;
    const target = INSPECTOR_ROUTE[inspector.waypoint];
    const d = distance(inspector, target);
    if (d < 5) inspector.waypoint = (inspector.waypoint + 1) % INSPECTOR_ROUTE.length;
    else {
      inspector.x += (target.x - inspector.x) / d * Math.min(d, 24 * dt);
      inspector.y += (target.y - inspector.y) / d * Math.min(d, 24 * dt);
    }
    inspector.checkClock -= dt;
    if (inspector.checkClock <= 0) {
      inspector.checkClock = 2;
      const pen = game.pens.find((entry) => distance(inspector, entry.view) < 70);
      if (pen && !inspector.checkedPens.has(pen.id)) {
        inspector.checkedPens.add(pen.id);
        const crowd = game.visitors.filter((visitor) => visitor.target === pen.id && visitor.state === 'viewing').length;
        if (pen.food < 25 || pen.clean < 25 || crowd >= 5 || game.flow > 80) {
          if (game.remaining != null) game.remaining = Math.max(0, game.remaining - 15);
          else game.score = Math.max(0, game.score - 200);
          addPopup(inspector.x, inspector.y - 26, game.remaining != null ? '-15 sec' : '-200', '#ef8b79');
          setToast('Inspector noted a care issue: penalty!', 1600);
          playSound('alert');
        } else if (pen.food > 70 && pen.clean > 70 && crowd < 3 && game.flow < 55) {
          game.score += 75;
          addPopup(inspector.x, inspector.y - 26, '+75 VIP', '#d3ef9b');
          setToast('Excellent care! VIP commendation +75.', 1500);
          playSound('win');
        }
      }
      if (inspector.waypoint === 0) inspector.checkedPens.clear();
    }
  }

  function updatePens(dt) {
    game.pens.forEach((pen) => {
      const crowd = game.visitors.filter((visitor) => visitor.target === pen.id && visitor.state === 'viewing').length;
      const stress = game.level === 4 && crowd >= 3 ? 2 : 1;
      pen.food = Math.max(0, pen.food - game.config.decay * stress * dt);
      pen.clean = Math.max(0, pen.clean - game.config.cleanDecay * stress * dt);
      if (pen.food <= 0 || pen.clean <= 0) {
        endGame(false, `The ${pen.name.toLowerCase()} habitat needs care. Keep every food and cleanliness meter above zero.`);
      }
    });
  }

  function endGame(won, reason) {
    if (game.state === 'GAME_OVER' || game.state === 'LEVEL_COMPLETE') return;
    game.state = won ? 'LEVEL_COMPLETE' : 'GAME_OVER';
    game.interact = false;
    ui.message.classList.remove('hidden');
    ui.messageIcon.textContent = won ? '🌿' : '🧭';
    ui.messageEyebrow.textContent = won ? 'A DAY WELL SPENT' : 'A LITTLE MORE CARE NEEDED';
    ui.messageTitle.textContent = won ? (game.level === 4 ? 'The inspector is impressed!' : 'The zoo is thriving!') : 'The gates are closing.';
    ui.messageText.textContent = won
      ? `Level ${game.level} complete. Your keepers earned ${game.score} care points, and the animals are smiling.`
      : reason;
    ui.continue.textContent = game.level < 4 ? 'Next level' : 'Play again';
    ui.summary.innerHTML = [
      [`${game.summary.feed}`, 'FEEDINGS'],
      [`${game.summary.clean}`, 'CLEAN UPS'],
      [`${game.summary.flow}`, 'CROWD GUIDES']
    ].map(([value, label]) => `<div class="summary-cell"><strong>${value}</strong><small>${label}</small></div>`).join('');
    if (won) playSound('win');
    else playSound('lose');
    updateHud(true);
  }

  function updatePlayer(dt) {
    const player = game.player;
    let dx = (keys.ArrowRight || keys.d ? 1 : 0) - (keys.ArrowLeft || keys.a ? 1 : 0);
    let dy = (keys.ArrowDown || keys.s ? 1 : 0) - (keys.ArrowUp || keys.w ? 1 : 0);
    const magnitude = Math.hypot(dx, dy);
    if (magnitude > 0) {
      dx /= magnitude;
      dy /= magnitude;
      const acceleration = 850;
      player.vx += dx * acceleration * dt;
      player.vy += dy * acceleration * dt;
      if (Math.abs(dx) > .1) player.facing = Math.sign(dx);
    } else {
      player.vx *= Math.pow(.001, dt);
      player.vy *= Math.pow(.001, dt);
    }
    const onSpill = game.spills.some((spill) => distance(player, spill) < 32);
    const maxSpeed = onSpill ? 105 : 210;
    const speed = Math.hypot(player.vx, player.vy);
    if (speed > maxSpeed) {
      player.vx = player.vx / speed * maxSpeed;
      player.vy = player.vy / speed * maxSpeed;
    }
    movePlayer(player.vx * dt, player.vy * dt);
    player.hitFlash = Math.max(0, player.hitFlash - dt);
    game.interact = !!keys.Space || !!keys.e || pointerKeys.has('interact');
    updateInteraction(dt);
  }

  function updateGame(dt) {
    if (game.state === 'LEVEL_INTRO') {
      game.introTime -= dt;
      if (game.introTime <= 0) game.state = 'PLAYING';
      return;
    }
    if (game.state !== 'PLAYING') return;
    game.elapsed += dt;
    if (game.remaining != null) {
      game.remaining = Math.max(0, game.remaining - dt);
    }
    updatePens(dt);
    if (game.state !== 'PLAYING') return;
    updateVisitors(dt);
    if (game.state !== 'PLAYING') return;
    updateHazards(dt);
    if (game.state !== 'PLAYING') return;
    updatePlayer(dt);
    updateBlockers(dt);
    updateInspector(dt);
    if (game.state !== 'PLAYING') return;
    if (game.level === 4) {
      game.rushAlert = Math.max(0, game.rushAlert - dt);
      game.waveClock -= dt;
      if (game.waveClock <= 0) {
        for (let i = 0; i < 7; i += 1) spawnVisitor();
        game.waveClock = 30;
        game.rushAlert = 3;
        setToast('RUSH WAVE! A tour bus just arrived.', 2300);
        playSound('alert');
      }
    }
    if (game.remaining === 0) {
      endGame(true, '');
      return;
    }
    if (game.score >= game.config.target) endGame(true, '');
    game.particles.forEach((particle) => {
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 90 * dt;
      particle.life -= dt;
    });
    game.particles = game.particles.filter((particle) => particle.life > 0);
    game.popups.forEach((popup) => {
      popup.y -= 24 * dt;
      popup.life -= dt;
    });
    game.popups = game.popups.filter((popup) => popup.life > 0);
  }

  function updateHud(force) {
    if (!game.config) {
      ui.level.textContent = `LEVEL ${String(game.selectedLevel || 1).padStart(2, '0')}`;
      ui.score.textContent = '000';
      ui.target.textContent = LEVELS[game.selectedLevel || 1].target;
      ui.timer.textContent = '∞';
      ui.flow.style.width = '0%';
      ui.habitat.innerHTML = '';
      return;
    }
    ui.level.textContent = `LEVEL ${String(game.level).padStart(2, '0')}`;
    ui.score.textContent = String(game.score).padStart(3, '0');
    ui.target.textContent = game.config.target;
    ui.timer.textContent = game.remaining == null ? '∞' : `${Math.ceil(game.remaining)}s`;
    ui.timer.classList.toggle('urgent', game.remaining != null && game.remaining < 20);
    ui.flow.style.width = `${game.flow}%`;
    ui.flow.style.background = game.flow >= 75 ? '#ed8274' : game.flow >= 42 ? '#efc16b' : '#88d3ae';
    ui.habitat.innerHTML = game.pens.map((pen) => {
      const minimum = Math.min(pen.food, pen.clean);
      const status = minimum < 20 ? 'danger' : minimum < 40 ? 'warning' : '';
      return `<span class="habitat-pill"><i class="habitat-dot ${status}"></i>${pen.animal} <b>${Math.round(pen.food)}/${Math.round(pen.clean)}</b></span>`;
    }).join('');
    const target = game.nearbyTarget || (game.player && findTarget());
    const task = target && currentTask(target);
    ui.hint.textContent = task ? `${target.label} · ${task.label}` : game.level === 1 ? 'Keep an eye on food, habitats & visitors' : 'Find the next task around the zoo';
  }

  function roundedRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  function fillRounded(x, y, w, h, r, color) {
    roundedRect(x, y, w, h, r);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function strokeRounded(x, y, w, h, r, color, width) {
    roundedRect(x, y, w, h, r);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function drawWorld() {
    ctx.fillStyle = '#739365';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = 'rgba(217, 231, 154, .045)';
    for (let y = 16; y < HEIGHT; y += 37) {
      for (let x = (y % 2) * 18; x < WIDTH; x += 44) {
        const seed = Math.sin(x * 13.13 + y * 8.31) * 43758.5;
        if (seed - Math.floor(seed) > .38) {
          ctx.beginPath();
          ctx.arc(x, y, 1 + (seed - Math.floor(seed)) * 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    ctx.fillStyle = '#c9b68a';
    ctx.fillRect(0, 287, WIDTH, 66);
    ctx.fillRect(431, 42, 98, 554);
    ctx.fillRect(315, 155, 119, 53);
    ctx.fillRect(315, 423, 119, 53);
    ctx.fillRect(527, 287, 115, 66);
    ctx.fillRect(594, 325, 50, 222);
    ctx.fillRect(315, 513, 333, 42);
    ctx.fillRect(431, 552, 98, 60);
    ctx.fillStyle = 'rgba(255,255,255,.17)';
    for (let x = 20; x < WIDTH; x += 42) ctx.fillRect(x, 318, 24, 2);
    for (let y = 55; y < HEIGHT; y += 42) ctx.fillRect(479, y, 2, 22);
    ctx.fillStyle = 'rgba(105, 83, 53, .13)';
    ctx.fillRect(0, 287, WIDTH, 4);
    ctx.fillRect(0, 349, WIDTH, 4);

    drawDecorations();
    drawEntry();
    game.pens.forEach(drawPen);
    drawStations();
    drawBooth();
    game.spills.forEach(drawSpill);
    game.visitors.forEach(drawVisitor);
    game.blockers.forEach(drawBlocker);
    if (game.inspector) drawInspector();
    if (game.player) drawPlayer();
    game.particles.forEach(drawParticle);
    game.popups.forEach(drawPopup);
    if (game.level === 1 && (game.state === 'PLAYING' || game.state === 'LEVEL_INTRO')) drawTutorial();
    drawActionProgress();
    if (game.level === 4 && game.state === 'PLAYING') drawRushStatus();
  }

  function drawDecorations() {
    const trees = [
      [24, 76], [370, 85], [573, 105], [928, 81], [29, 310], [934, 315],
      [366, 390], [568, 392], [930, 565], [25, 571], [683, 575], [882, 563]
    ];
    trees.forEach(([x, y], i) => {
      ctx.fillStyle = 'rgba(38, 72, 49, .25)';
      ctx.beginPath(); ctx.ellipse(x + 2, y + 12, 17, 7, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = i % 2 ? '#496f4d' : '#557d50';
      ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(187, 211, 135, .32)';
      ctx.beginPath(); ctx.arc(x - 4, y - 4, 4, 0, Math.PI * 2); ctx.fill();
    });
    ctx.fillStyle = 'rgba(67, 93, 60, .12)';
    ctx.fillRect(0, 0, WIDTH, 34);
    ctx.fillStyle = 'rgba(244, 239, 213, .6)';
    ctx.font = '9px "DM Mono", monospace';
    ctx.fillText('WILLOWBROOK ZOO  ·  EST. 1986', 24, 24);
  }

  function drawEntry() {
    fillRounded(445, 578, 70, 38, 7, '#aa815a');
    strokeRounded(445, 578, 70, 38, 7, '#ead0a2', 2);
    ctx.fillStyle = '#f6edce';
    ctx.font = 'bold 9px "DM Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('WELCOME', 480, 601);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#2c4635';
    ctx.fillRect(431, 552, 5, 26);
    ctx.fillRect(524, 552, 5, 26);
  }

  function drawMeter(x, y, width, value, label, tint) {
    const flash = value < 20 && Math.sin(game.elapsed * 9) > 0;
    ctx.fillStyle = '#26382f';
    roundedRect(x, y, width, 15, 5); ctx.fill();
    ctx.fillStyle = flash ? '#f0786e' : '#13241c';
    ctx.font = '7px "DM Mono", monospace';
    ctx.fillText(label, x + 7, y + 10);
    const barX = x + 39;
    const barWidth = width - 63;
    fillRounded(barX, y + 5, barWidth, 5, 3, '#4d5d4b');
    const color = value < 20 ? '#ed796e' : value < 40 ? '#edbd64' : tint;
    if (value > 0) fillRounded(barX, y + 5, Math.max(2, barWidth * value / 100), 5, 3, color);
    ctx.textAlign = 'right';
    ctx.fillStyle = value < 40 ? color : '#dce8d7';
    ctx.fillText(`${Math.round(value)}%`, x + width - 5, y + 10);
    ctx.textAlign = 'left';
  }

  function drawPen(pen) {
    ctx.fillStyle = 'rgba(28, 48, 34, .28)';
    roundedRect(pen.x + 3, pen.y + 4, pen.w, pen.h, 12); ctx.fill();
    fillRounded(pen.x, pen.y, pen.w, pen.h, 12, pen.id === 'pen-2' ? '#b5a477' : '#b5a77d');
    ctx.save();
    roundedRect(pen.x + 5, pen.y + 5, pen.w - 10, pen.h - 10, 9);
    ctx.clip();
    ctx.fillStyle = pen.id === 'pen-2' ? '#9a8156' : '#8ca16a';
    ctx.fillRect(pen.x + 5, pen.y + 5, pen.w - 10, pen.h - 10);
    ctx.fillStyle = 'rgba(244, 229, 173, .17)';
    for (let i = 0; i < 8; i += 1) {
      ctx.beginPath();
      ctx.ellipse(pen.x + 23 + i * 36, pen.y + 44 + (i % 3) * 37, 22, 7, -.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    strokeRounded(pen.x, pen.y, pen.w, pen.h, 12, '#584c37', 5);
    strokeRounded(pen.x + 4, pen.y + 4, pen.w - 8, pen.h - 8, 9, 'rgba(246, 225, 175, .38)', 1);
    for (let x = pen.x + 15; x < pen.x + pen.w; x += 22) {
      ctx.fillStyle = '#594a35';
      ctx.fillRect(x, pen.y - 1, 3, 10);
      ctx.fillRect(x, pen.y + pen.h - 9, 3, 10);
    }
    ctx.fillStyle = '#25392e';
    fillRounded(pen.x + 74, pen.y + 12, 112, 22, 7, 'rgba(31, 51, 39, .87)');
    ctx.fillStyle = '#f4f0dc';
    ctx.font = 'bold 10px "DM Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(pen.animal, pen.x + pen.w / 2, pen.y + 27);
    ctx.font = '8px "DM Mono", monospace';
    ctx.fillStyle = 'rgba(255,255,255,.78)';
    ctx.fillText(pen.name.toUpperCase(), pen.x + pen.w / 2, pen.y + pen.h - 15);
    ctx.font = '42px "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
    ctx.fillText(pen.emoji, pen.x + pen.w / 2, pen.y + 91);
    ctx.textAlign = 'left';
    drawMeter(pen.x + 5, pen.y - 37, pen.w - 10, pen.food, 'FOOD', '#e8d071');
    drawMeter(pen.x + 5, pen.y - 20, pen.w - 10, pen.clean, 'CLEAN', '#8dd8b1');
    if (pen.fence > 0) {
      ctx.save();
      ctx.fillStyle = 'rgba(187, 58, 46, .22)';
      roundedRect(pen.x, pen.y, pen.w, pen.h, 12); ctx.fill();
      ctx.fillStyle = '#ffe4d0';
      fillRounded(pen.x + 60, pen.y + 55, 138, 35, 9, '#a94439');
      ctx.textAlign = 'center';
      ctx.font = 'bold 10px "DM Mono", monospace';
      ctx.fillText(`FENCE! ${Math.ceil(pen.fenceTime)}s`, pen.x + 129, pen.y + 77);
      ctx.restore();
    }
    ctx.restore();
  }

  function drawStation(x, y, icon, title, tint) {
    ctx.fillStyle = 'rgba(23, 42, 34, .2)';
    ctx.beginPath(); ctx.ellipse(x, y + 20, 39, 9, 0, 0, Math.PI * 2); ctx.fill();
    fillRounded(x - 34, y - 18, 68, 42, 9, '#294438');
    strokeRounded(x - 34, y - 18, 68, 42, 9, tint, 2);
    fillRounded(x - 27, y - 13, 54, 7, 3, tint);
    ctx.font = '22px "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(icon, x, y + 12);
    ctx.fillStyle = '#edf1d9';
    ctx.font = 'bold 8px "DM Sans", sans-serif';
    ctx.fillText(title, x, y + 37);
    ctx.textAlign = 'left';
  }

  function drawStations() {
    if (game.level < 3) drawStation(791, 388, '🧺', 'FOOD SHED', '#e5cc7d');
    else {
      drawStation(795, 370, '🥬', 'GREENS', '#8cd3a6');
      drawStation(795, 446, '🥩', 'MEAT', '#e69a81');
    }
    ctx.fillStyle = 'rgba(39, 64, 46, .2)';
    ctx.beginPath(); ctx.ellipse(791, 503, 34, 8, 0, 0, Math.PI * 2); ctx.fill();
    fillRounded(760, 481, 62, 39, 8, '#536f56');
    strokeRounded(760, 481, 62, 39, 8, '#aac69a', 1);
    ctx.textAlign = 'center';
    ctx.font = '18px "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
    ctx.fillText('🧹', 791, 507);
    ctx.font = '7px "DM Mono", monospace';
    ctx.fillStyle = '#edf1d9';
    ctx.fillText('MOP STAND', 791, 530);
    ctx.textAlign = 'left';
  }

  function drawBooth() {
    fillRounded(438, 541, 84, 36, 8, '#7b5745');
    strokeRounded(438, 541, 84, 36, 8, '#d7bb8d', 2);
    fillRounded(433, 536, 94, 12, 5, '#d7a66f');
    ctx.fillStyle = '#f4edd4';
    ctx.textAlign = 'center';
    ctx.font = 'bold 8px "DM Mono", monospace';
    ctx.fillText('VISITOR HELP', 480, 563);
    ctx.font = '14px "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
    ctx.fillText('🗺️', 480, 535);
    ctx.textAlign = 'left';
  }

  function drawVisitor(visitor) {
    ctx.fillStyle = 'rgba(37, 51, 39, .24)';
    ctx.beginPath(); ctx.ellipse(visitor.x, visitor.y + 6, 8, 4, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = visitor.shirt;
    fillRounded(visitor.x - 5, visitor.y - 3, 10, 13, 4, visitor.shirt);
    ctx.fillStyle = visitor.color;
    ctx.beginPath(); ctx.arc(visitor.x, visitor.y - 7, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f3e7d1';
    ctx.beginPath(); ctx.arc(visitor.x + 1, visitor.y - 8, 1, 0, Math.PI * 2); ctx.fill();
  }

  function drawBlocker(blocker) {
    const width = blocker.group ? 36 : 24;
    ctx.fillStyle = 'rgba(32, 45, 37, .25)';
    ctx.beginPath(); ctx.ellipse(blocker.x, blocker.y + 9, width / 2, 5, 0, 0, Math.PI * 2); ctx.fill();
    const count = blocker.group ? 3 : 2;
    for (let i = 0; i < count; i += 1) {
      const x = blocker.x + (i - (count - 1) / 2) * 12;
      ctx.fillStyle = i === 0 && blocker.group ? '#fff1aa' : blocker.color;
      fillRounded(x - 4, blocker.y - 1, 8, 12, 4, ctx.fillStyle);
      ctx.fillStyle = '#e9c5a7';
      ctx.beginPath(); ctx.arc(x, blocker.y - 5, 4, 0, Math.PI * 2); ctx.fill();
    }
    if (blocker.group) {
      ctx.fillStyle = '#efcd79';
      ctx.beginPath(); ctx.moveTo(blocker.x - 2, blocker.y - 19); ctx.lineTo(blocker.x + 9, blocker.y - 14); ctx.lineTo(blocker.x - 2, blocker.y - 9); ctx.fill();
    } else {
      ctx.fillStyle = '#4d5350';
      fillRounded(blocker.x + 9, blocker.y - 1, 13, 11, 3, '#59605c');
      ctx.fillStyle = '#d5ddd1';
      ctx.beginPath(); ctx.arc(blocker.x + 12, blocker.y + 11, 2, 0, Math.PI * 2); ctx.arc(blocker.x + 20, blocker.y + 11, 2, 0, Math.PI * 2); ctx.fill();
    }
  }

  function drawInspector() {
    const person = game.inspector;
    ctx.fillStyle = 'rgba(35, 45, 39, .27)';
    ctx.beginPath(); ctx.ellipse(person.x, person.y + 8, 11, 5, 0, 0, Math.PI * 2); ctx.fill();
    fillRounded(person.x - 7, person.y - 6, 14, 19, 6, '#526b83');
    ctx.fillStyle = '#e2bb96';
    ctx.beginPath(); ctx.arc(person.x, person.y - 9, 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#d8c47c';
    ctx.beginPath(); ctx.arc(person.x, person.y - 14, 6, Math.PI, Math.PI * 2); ctx.fill();
    ctx.save();
    ctx.strokeStyle = 'rgba(245, 233, 178, .2)';
    ctx.setLineDash([3, 5]);
    ctx.beginPath(); ctx.arc(person.x, person.y, 56, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    fillRounded(person.x + 8, person.y - 23, 20, 15, 4, '#24352d');
    ctx.fillStyle = '#f2e9c3';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('📋', person.x + 18, person.y - 12);
    ctx.textAlign = 'left';
  }

  function drawPlayer() {
    const player = game.player;
    ctx.fillStyle = 'rgba(35, 45, 36, .28)';
    ctx.beginPath(); ctx.ellipse(player.x, player.y + 9, 11, 5, 0, 0, Math.PI * 2); ctx.fill();
    fillRounded(player.x - 8, player.y - 5, 16, 20, 6, player.hitFlash > 0 ? '#e87568' : '#365c48');
    fillRounded(player.x - 11, player.y - 6, 7, 10, 3, '#d3ef9b');
    ctx.fillStyle = '#e6bc95';
    ctx.beginPath(); ctx.arc(player.x, player.y - 10, 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#c9a56e';
    ctx.beginPath(); ctx.ellipse(player.x, player.y - 15, 9, 4, 0, Math.PI, Math.PI * 2); ctx.fill();
    ctx.fillRect(player.x - 6, player.y - 15, 12, 2);
    if (player.carry) {
      const items = { food: '🧺', greens: '🥬', meat: '🥩' };
      ctx.font = '15px "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(items[player.carry], player.x, player.y - 27);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#d3ef9b';
      ctx.beginPath(); ctx.arc(player.x + 9, player.y - 30, 2, 0, Math.PI * 2); ctx.fill();
    }
  }

  function drawSpill(spill) {
    ctx.fillStyle = `rgba(121, 206, 220, ${.55 + Math.sin(game.elapsed * 5) * .1})`;
    ctx.beginPath();
    ctx.ellipse(spill.x, spill.y, 20, 10, -.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(221, 255, 246, .8)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(spill.x - 3, spill.y - 1, 9, 3, -.25, 0, Math.PI * 2); ctx.stroke();
  }

  function drawParticle(particle) {
    ctx.globalAlpha = Math.max(0, particle.life / particle.maxLife);
    if (particle.glyph) {
      ctx.fillStyle = particle.color;
      ctx.font = '12px sans-serif';
      ctx.fillText(particle.glyph, particle.x, particle.y);
    } else {
      ctx.fillStyle = particle.color;
      ctx.beginPath(); ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawPopup(popup) {
    ctx.globalAlpha = Math.max(0, popup.life / popup.maxLife);
    ctx.textAlign = 'center';
    ctx.font = 'bold 13px "DM Mono", monospace';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(35, 52, 40, .65)';
    ctx.strokeText(popup.text, popup.x, popup.y);
    ctx.fillStyle = popup.color;
    ctx.fillText(popup.text, popup.x, popup.y);
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
  }

  function drawTutorial() {
    const callouts = [
      { x: 678, y: 346, text: '1  PICK UP FOOD', toX: 760, toY: 387 },
      { x: 173, y: 77, text: '2  FEED + CLEAN', toX: 180, toY: 109 },
      { x: 382, y: 493, text: '3  GUIDE VISITORS', toX: 450, toY: 543 }
    ];
    ctx.font = '8px "DM Mono", monospace';
    callouts.forEach((item, index) => {
      if (game.score > 0 && index === 0) return;
      if (game.score > 100 && index === 1) return;
      if (game.score > 220 && index === 2) return;
      fillRounded(item.x, item.y, 103, 17, 5, 'rgba(28, 47, 36, .87)');
      ctx.fillStyle = '#e6efcf';
      ctx.fillText(item.text, item.x + 6, item.y + 11);
      ctx.strokeStyle = 'rgba(230, 239, 207, .7)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(item.x + 50, item.y + 17); ctx.lineTo(item.toX, item.toY); ctx.stroke();
    });
    const urgentPen = game.pens.reduce((best, pen) =>
      Math.min(pen.food, pen.clean) < Math.min(best.food, best.clean) ? pen : best, game.pens[0]);
    if (urgentPen && Math.min(urgentPen.food, urgentPen.clean) < 60) {
      const d = distance(game.player, urgentPen.view);
      const angle = Math.atan2(urgentPen.view.y - game.player.y, urgentPen.view.x - game.player.x);
      const x = game.player.x + Math.cos(angle) * 32;
      const y = game.player.y + Math.sin(angle) * 32;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.fillStyle = '#f5e29b';
      ctx.beginPath(); ctx.moveTo(9, 0); ctx.lineTo(-5, -5); ctx.lineTo(-2, 0); ctx.lineTo(-5, 5); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }

  function drawActionProgress() {
    if (!game.action) return;
    const target = game.action.target;
    const progress = Math.min(1, game.action.progress / game.action.duration);
    ctx.strokeStyle = '#283b30';
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(target.x, target.y - 23, 12, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#d3ef9b';
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(target.x, target.y - 23, 12, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress); ctx.stroke();
    ctx.lineCap = 'butt';
  }

  function drawRushStatus() {
    const untilWave = Math.max(0, Math.ceil(game.waveClock));
    fillRounded(795, 37, 135, 23, 6, 'rgba(29, 47, 38, .82)');
    ctx.fillStyle = game.rushAlert > 0 || game.waveClock < 5 ? '#f0b968' : '#dce9d5';
    ctx.font = '8px "DM Mono", monospace';
    ctx.fillText(game.rushAlert > 0 ? 'BUS JUST ARRIVED!' : game.waveClock < 5 ? 'BUS ARRIVING!' : `RUSH WAVE IN ${untilWave}s`, 805, 52);
  }

  function draw() {
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    drawWorld();
    if (game.state === 'LEVEL_INTRO') {
      fillRounded(362, 274, 236, 65, 12, 'rgba(23, 41, 32, .88)');
      ctx.fillStyle = '#d3ef9b';
      ctx.textAlign = 'center';
      ctx.font = '9px "DM Mono", monospace';
      ctx.fillText(`LEVEL ${String(game.level).padStart(2, '0')}`, 480, 297);
      ctx.fillStyle = '#f3f1de';
      ctx.font = 'bold 17px Fraunces, Georgia, serif';
      ctx.fillText(game.config.name, 480, 323);
      ctx.textAlign = 'left';
    }
  }

  function frame(timestamp) {
    const dt = Math.min(.05, Math.max(0, (timestamp - previousTime) / 1000 || 0));
    previousTime = timestamp;
    updateGame(dt);
    draw();
    uiClock += dt;
    if (uiClock > .12) {
      updateHud(false);
      uiClock = 0;
    }
    if (toastTimeout > 0) {
      toastTimeout -= dt * 1000;
      if (toastTimeout <= 0) ui.toast.classList.remove('visible');
    }
    requestAnimationFrame(frame);
  }

  document.querySelectorAll('.level-choice').forEach((button) => {
    button.addEventListener('click', () => {
      game.selectedLevel = Number(button.dataset.level);
      document.querySelectorAll('.level-choice').forEach((choice) => choice.classList.toggle('selected', choice === button));
      ui.level.textContent = `LEVEL ${String(game.selectedLevel).padStart(2, '0')}`;
      ui.target.textContent = LEVELS[game.selectedLevel].target;
    });
  });
  $('startButton').addEventListener('click', () => startLevel(game.selectedLevel || 1));
  $('restartButton').addEventListener('click', () => {
    if (game.level) startLevel(game.level);
    else startLevel(game.selectedLevel || 1);
  });
  $('menuButton').addEventListener('click', resetToMenu);
  ui.continue.addEventListener('click', () => startLevel(game.level < 4 ? game.level + 1 : 1));

  window.addEventListener('keydown', (event) => {
    const key = event.key === ' ' ? 'Space' : event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(event.key)) event.preventDefault();
    if (event.key === ' ' && game.state === 'MENU') {
      startLevel(game.selectedLevel || 1);
      return;
    }
    keys[key] = true;
  });
  window.addEventListener('keyup', (event) => {
    const key = event.key === ' ' ? 'Space' : event.key.length === 1 ? event.key.toLowerCase() : event.key;
    keys[key] = false;
  });
  window.addEventListener('blur', () => {
    Object.keys(keys).forEach((key) => { keys[key] = false; });
    pointerKeys.clear();
  });

  document.querySelectorAll('[data-move]').forEach((button) => {
    const direction = button.dataset.move;
    const mapping = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
    const key = mapping[direction];
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      keys[key] = true;
      button.setPointerCapture(event.pointerId);
    });
    const release = () => { keys[key] = false; };
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('lostpointercapture', release);
  });
  document.querySelector('[data-action="interact"]').addEventListener('pointerdown', (event) => {
    event.preventDefault();
    pointerKeys.add('interact');
    event.currentTarget.setPointerCapture(event.pointerId);
  });
  const releaseInteract = () => pointerKeys.delete('interact');
  document.querySelector('[data-action="interact"]').addEventListener('pointerup', releaseInteract);
  document.querySelector('[data-action="interact"]').addEventListener('pointercancel', releaseInteract);

  updateHud(true);
  draw();
  requestAnimationFrame(frame);
})();