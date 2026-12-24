// A deterministic timeline. The player and the offline exporter draw the same frame at t.
(() => {
  'use strict';
  const ctx = document.querySelector('#stage').getContext('2d', { alpha: false });
  const ink = '#101831';
  const base = '#0a1021';
  const card = '#17213e';
  const edge = '#374365';
  const paper = '#f6f8ff';
  const dim = '#b8c4e0';
  const slate = '#566482';
  const mint = '#51edc9';
  const teal = '#00776c';
  const lilac = '#a9a5ff';
  const blue = '#5147eb';
  const coral = '#ff858d';
  const red = '#b13249';
  const sans = '"Helvetica Neue", Arial, sans-serif';
  const mono = 'Menlo, Consolas, monospace';

  const chapters = [
    {
      label: 'Brief',
      seconds: 5,
      title: ['Start with a', 'requirement.'],
      copy: [
        'When a member signs in,',
        'show “Welcome back” and',
        'their avatar on the dashboard.',
      ],
      paint: brief,
    },
    {
      label: 'Draft',
      seconds: 6,
      title: ['An agent drafts', 'five cases.'],
      copy: [
        'It explores the portal and pairs',
        'checks written in Markdown',
        'with browser actions in JSON.',
      ],
      paint: draft,
    },
    {
      label: 'Verify',
      seconds: 6,
      title: ['Catch a bug', 'on purpose.'],
      copy: [
        'The test must pass on a good',
        'build and fail for the right reason',
        'when we hide the avatar.',
      ],
      paint: verify,
    },
    {
      label: 'Replay',
      seconds: 6,
      title: ['One approval.', 'Three browsers.'],
      copy: [
        'Playwright replays all five cases',
        'from the approved files with',
        'zero model calls.',
      ],
      paint: replay,
    },
    {
      label: 'Repair',
      seconds: 6,
      title: ['The button gets', 'a new label.'],
      copy: [
        'Sentinel reproduces the failure',
        'and proposes one label change.',
        'A reviewer decides.',
      ],
      paint: repair,
    },
    {
      label: 'Protect',
      seconds: 5,
      title: ['A real bug still', 'fails the test.'],
      copy: [
        'The new button works, but the',
        'greeting is wrong. Sentinel reports',
        'the failure and keeps the check.',
      ],
      paint: protect,
    },
  ];
  const duration = chapters.reduce((n, c) => n + c.seconds, 0);
  const clamp = (v) => Math.max(0, Math.min(v, 1));
  const ramp = (t, start, length) => clamp((t - start) / length);
  const ease = (t, start, length = 0.48) => 1 - (1 - ramp(t, start, length)) ** 3;

  function local(x, y, paint, alpha = 1, scale = 1) {
    if (alpha <= 0) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.globalAlpha *= alpha;
    paint();
    ctx.restore();
  }

  function rect(x, y, w, h, r, color, stroke = '', width = 2) {
    if (!w || !h) return;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    if (color) {
      ctx.fillStyle = color;
      ctx.fill();
    }
    if (stroke) {
      ctx.lineWidth = width;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function disk(x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fill();
  }

  function path(d, color, width = 0, progress = 1) {
    const shape = new Path2D(d);
    ctx.save();
    if (width) {
      ctx.lineJoin = ctx.lineCap = 'round';
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      if (progress < 1) ctx.setLineDash([progress * 36, 64]);
      ctx.stroke(shape);
    } else {
      ctx.fillStyle = color;
      ctx.fill(shape);
    }
    ctx.restore();
  }

  function text(value, x, y, size, color = paper, weight = 500, font = sans, max = 0) {
    ctx.font = `${weight} ${size}px ${font}`;
    ctx.letterSpacing = (font === mono ? 0 : -size * 0.025) + 'px';
    ctx.fillStyle = color;
    if (max) ctx.fillText(value, x, y, max);
    else ctx.fillText(value, x, y);
  }

  function icon(x, y, color, kind = 'check', progress = 1) {
    local(x, y, () => {
      if (kind === 'check') path('M-10 0 -3 7 11 -8', color, 4.5, progress);
      else if (kind === 'cross') path('M-8 -8 8 8 M8 -8 -8 8', color, 4);
      else if (kind === 'arrow') path('M-10 0H10M3 -7 10 0 3 7', color, 3);
      else if (kind === 'file')
        path('M-9 -13H3L10 -6V13H-9ZM3 -13V-6H10M-4 1H5M-4 6H3', color, 2.5);
      else if (kind === 'user') {
        disk(0, -5, 6, color);
        path('M-11 10C-11 -1 11 -1 11 10Z', color);
      }
    });
  }

  function mark(x, y, size) {
    local(
      x,
      y,
      () => {
        path('M64 10 108 32V47L103 50 64 31 40 42V45L92 63 77 77 26 59Q20 57 20 50V32Z', '#8178ff');
        path(
          'M20 66 39 73V79L65 91 108 52V71L104 75V80Q104 88 97 93L64 118 27 93Q20 88 20 80Z',
          mint,
        );
      },
      1,
      size / 128,
    );
  }

  function backdrop() {
    rect(0, 0, 1440, 720, 0, base);
    for (let y = 115; y < 610; y += 26)
      for (let x = 700; x < 1420; x += 26) disk(x, y, 1.35, '#263150');
    for (const radius of [260, 325]) {
      ctx.beginPath();
      ctx.arc(1054, 351, radius, 0, Math.PI * 2);
      ctx.strokeStyle = '#1a2542';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    mark(57, 35, 58);
    text('Sentinel', 123, 78, 39, paper, 700);
    rect(289, 45, 2, 38, 0, edge);
    text('How it works', 318, 75, 29, dim, 500);
    rect(1088, 39, 284, 49, 24, '#101a30', '#31405b');
    disk(1117, 63, 6, mint);
    text('SYNTHETIC DEMO', 1154, 71, 21, dim, 600, mono);
  }

  function bar(index, t) {
    chapters.forEach(({ label, seconds }, i) => {
      const x = 70 + i * 220;
      const filled = i < index ? 1 : i === index ? clamp(t / seconds) : 0;
      rect(x, 622, 198, 5, 2.5, '#2a3452');
      rect(x, 622, 198 * filled, 5, 2.5, i === index ? mint : '#59798e');
      text('0' + (i + 1), x, 669, 21, i === index ? mint : '#8b9ab9', 500, mono);
      text(label, x + 45, 669, 27, i === index ? paper : '#a3b0cd', i === index ? 700 : 500);
    });
  }

  function pointer(t, at, x, y) {
    const inView = ramp(t, at - 0.58, 0.2) - ramp(t, at + 0.16, 0.17);
    const move = 1 - ease(t, at - 0.58, 0.56);
    const hit = Math.sin(Math.PI * ramp(t, at - 0.08, 0.23));
    local(
      x + 80 * move,
      y + 62 * move,
      () => {
        const ring = ramp(t, at, 0.33);
        if (ring > 0)
          local(
            0,
            0,
            () => rect(-32 * ring, -32 * ring, 64 * ring, 64 * ring, 32 * ring, '', paper, 3),
            1 - ring,
          );
        const arrow = 'M0 0 7 42 16 31 26 48 35 43 25 26 40 23Z';
        path(arrow, ink, 5);
        path(arrow, paper);
      },
      inView,
      1 - 0.18 * hit,
    );
  }

  // The illustration area is 600 by 460. Each scene is drawn in its own coordinates.
  function windowFrame(route, height = 410) {
    rect(8, 9, 584, height, 23, '#36309b');
    rect(0, 0, 584, height, 23, paper);
    rect(0, 0, 584, 62, [23, 23, 0, 0], '#e2e7f7');
    ['#f47a82', '#f6ba5a', '#42c5aa'].forEach((c, i) => disk(32 + i * 24, 31, 7, c));
    rect(116, 12, 441, 38, 12, paper);
    text(route, 143, 39, 22, slate, 500, mono);
  }

  function dashboard(title, error = false) {
    windowFrame('/dashboard', 365);
    rect(23, 86, 538, 62, 12, ink);
    text('Member portal', 45, 126, 25, paper, 600);
    disk(524, 117, 21, mint);
    icon(524, 117, ink, 'user');
    text(title, 39, 224, 47, error ? red : ink, 700);
    for (const x of [40, 214, 388]) {
      rect(x, 260, 155, 67, 11, '#e4e9f8');
      rect(x + 15, 276, 66, 9, 4, '#b2bfdf');
      rect(x + 15, 296, 111, 14, 5, '#cbd5ec');
    }
  }

  function brief(t) {
    const clickAt = 2.2;
    const done = ease(t, clickAt + 0.06, 0.45);
    local(
      0,
      21 - 18 * done,
      () => {
        windowFrame('/login');
        text('Sign in', 54, 130, 42, ink, 700);
        rect(54, 159, 476, 58, 11, '#e9edfa', '#c8d1eb');
        icon(83, 188, slate, 'user');
        text('Active member', 112, 197, 26, ink, 500);
        rect(54, 233, 476, 58, 11, '#e9edfa', '#c8d1eb');
        path('M76 258V253A8 8 0 0 1 92 253V258', slate, 3);
        rect(72, 257, 24, 18, 4, slate);
        for (let i = 0; i < 8; i++)
          disk(117 + i * 19, 262, 5 * ease(t, 0.38 + i * 0.106, 0.15), ink);
        const down = Math.sin(ramp(t, clickAt - 0.1, 0.25) * Math.PI);
        rect(54 + down * 5, 315 + down * 2, 476 - down * 10, 63 - down * 4, 12, blue);
        text('Sign In', 246, 356, 29, paper, 700);
        icon(494, 347, paper, 'arrow');
        pointer(t, clickAt, 340, 351);
      },
      1 - done,
    );
    local(
      0,
      17 + 30 * (1 - done),
      () => {
        dashboard('Welcome back');
        rect(40, 237, 315 * ease(t, 2.7, 0.7), 6, 3, '#00bda5');
        const shown = ease(t, 2.92);
        local(
          50,
          362 + (1 - shown) * 19,
          () => {
            rect(0, 0, 485, 78, 19, '#10383a', '#297368');
            disk(41, 39, 20, mint);
            icon(41, 39, ink, 'check', ease(t, 3.1, 0.4));
            text('Expected result confirmed', 79, 49, 29, mint, 600);
          },
          shown,
        );
      },
      done,
    );
  }

  function draft(t) {
    rect(0, 0, 584, 325, 22, paper);
    icon(38, 40, blue, 'file');
    text('auth-login.test.md', 70, 48, 25, ink, 600, mono);
    rect(0, 75, 584, 2, 0, '#dbe1f3');
    const cases = [
      ['Active member', 'Dashboard'],
      ['Wrong password', 'Denied'],
      ['Unknown account', 'Denied'],
      ['Empty password', 'Required'],
      ['Empty email', 'Required'],
    ];
    cases.forEach(([name, expected], i) => {
      const amount = ease(t, 0.1 + i * 0.32, 0.42);
      local(
        22 * (1 - amount),
        113 + i * 45,
        () => {
          text('0' + (i + 1), 28, 0, 19, slate, 500, mono);
          text(name, 85, 0, 26, ink, 600);
          icon(355, -9, '#919fc3', 'arrow');
          text(expected, 402, 0, 25, i === 0 ? teal : '#5348bc', 600);
        },
        amount,
      );
    });
    const sheet = ease(t, 1.8, 0.57);
    local(
      0,
      343 + (1 - sheet) * 32,
      () => {
        rect(0, 0, 584, 121, 19, card, edge);
        text('{ }', 25, 40, 23, lilac, 600, mono);
        text('auth-login.plan.json', 89, 41, 23, dim, 500, mono);
        ['Open', 'Fill', 'Click'].forEach((op, i) => {
          local(
            30 + i * 181,
            61,
            () => {
              rect(0, 0, 131, 45, 11, '#293567');
              text(op, op === 'Fill' ? 49 : 35, 31, 24, paper, 600);
              if (i < 2) icon(155, 23, mint, 'arrow');
            },
            ease(t, 2.36 + i * 0.34),
          );
        });
      },
      sheet,
    );
  }

  function verify(t) {
    const row = (offset, faulty) => {
      const start = faulty ? 2.1 : 0.3;
      const show = ease(t, start - 0.2, 0.5);
      const result = ease(t, start + 0.75);
      const tone = faulty ? coral : mint;
      local(
        0,
        offset + 20 * (1 - show),
        () => {
          rect(0, 0, 584, 213, 22, card, edge);
          text(faulty ? 'Hidden avatar' : 'Good build', 28, 46, 30, paper, 600);
          rect(27, 70, 530, 114, 13, paper);
          text('Welcome back', 51, 139, 32, ink, 700);
          const visible = faulty ? 1 - ease(t, start + 0.4, 0.35) : 1;
          local(
            490,
            127,
            () => {
              disk(0, 0, 33, '#dcdffd');
              local(0, 0, () => icon(0, 0, blue, 'user'), 1, 1.75);
            },
            visible,
          );
          if (faulty) {
            ctx.save();
            ctx.setLineDash([6, 6]);
            rect(456, 93, 68, 68, 34, '', red, 3);
            ctx.restore();
            local(489, 127, () => icon(0, 0, red, 'cross'), result, 1.4);
          }
          local(
            0,
            0,
            () => {
              const x = faulty ? 289 : 437;
              disk(x, 36, 17, tone);
              icon(x, 36, ink, faulty ? 'cross' : 'check');
              text(faulty ? 'Fails as expected' : 'Pass', x + 30, 45, 26, tone, 600);
            },
            result,
          );
        },
        show,
      );
    };
    row(0, false);
    row(237, true);
  }

  function approveButton(t, x, y) {
    const approved = ease(t, 0, 0.3);
    rect(x, y, 190, 59, 14, approved > 0.5 ? mint : blue);
    if (approved > 0.5) {
      icon(x + 29, y + 30, ink);
      text('Approved', x + 53, y + 39, 25, ink, 700);
    } else {
      text('Approve', x + 43, y + 39, 26, paper, 700);
    }
    pointer(t, 0, x + 132, y + 38);
  }

  function replay(t) {
    rect(0, 2, 584, 111, 21, paper);
    disk(54, 57, 30, '#e0e1ff');
    local(54, 57, () => icon(0, 0, blue, 'user'), 1, 1.28);
    text('Owner review', 107, 50, 30, ink, 700);
    text('5 cases · 12 checks', 108, 82, 20, slate, 500, mono, 230);
    approveButton(t - 1.32, 365, 28);
    rect(46, 113, 3, ease(t, 1.4, 1.6) * 286, 1, edge);
    ['Chromium', 'Firefox', 'WebKit'].forEach((engine, i) => {
      const start = 1.62 + i * 0.57;
      const progress = ease(t, start);
      local(
        0,
        170 + i * 112,
        () => {
          disk(47, 0, 13, base);
          disk(47, 0, 8, lilac);
          rect(64, -1, 40, 2, 0, edge);
          rect(92, -44, 492, 88, 18, card, edge);
          text(engine, 118, 10, 30, paper, 600);
          let count = 0;
          for (let j = 0; j < 5; j++) {
            const fill = ease(t, start + 0.2 + j * 0.16, 0.21);
            rect(321 + j * 29, -12, 21, 24, 5, '#394766');
            if (fill > 0) {
              count++;
              rect(321 + j * 29, 12 - fill * 24, 21, fill * 24, 5, mint);
            }
          }
          text(`${count}/5`, 489, 10, 29, count === 5 ? mint : dim, 600, mono);
        },
        progress,
      );
    });
  }

  function repair(t) {
    rect(0, 0, 584, 304, 22, card, edge);
    text('auth-login.plan.json', 31, 52, 25, paper, 500, mono);
    text('submitButton', 32, 108, 25, dim, 500, mono);
    const line = (i, txt, color, bg) => {
      const show = ease(t, 0.35 + i * 0.8, 0.52);
      local(
        22 * (1 - show),
        136 + i * 71,
        () => {
          rect(20, 0, 544, 62, 11, bg);
          text(txt, 40, 41, 28, color, 600, mono);
        },
        show,
      );
    };
    line(0, '−  "name": "Sign In"', coral, '#3f263b');
    line(1, '+  "name": "Log in"', mint, '#123e42');
    const ready = ease(t, 2.0);
    local(
      0,
      328 + 18 * (1 - ready),
      () => {
        rect(0, 0, 584, 120, 22, paper);
        text('12 checks', 28, 54, 32, ink, 700);
        text('unchanged', 29, 91, 28, teal, 600);
        approveButton(t - 3.62, 365, 30);
      },
      ready,
    );
  }

  function protect(t) {
    dashboard('Access denied', true);
    const issue = ease(t, 0.7, 0.58);
    local(
      0,
      0,
      () => {
        rect(24, 167, 365, 79, 12, '', '#db4961', 4);
        disk(489, 208, 22, red);
        icon(489, 208, paper, 'cross');
      },
      issue,
    );
    const visible = ease(t, 1.24, 0.53);
    local(
      12,
      308 + (1 - visible) * 40,
      () => {
        rect(0, 0, 560, 144, 19, '#391f35', '#91425a');
        disk(36, 37, 15, coral);
        icon(36, 37, ink, 'cross');
        text('check:greeting:wrong-text', 66, 46, 23, coral, 600, mono, 465);
        text('Expected “Welcome back”', 27, 91, 29, paper, 600);
        text('No repair proposed', 28, 125, 23, '#ffc0cb', 500);
      },
      visible,
    );
  }

  function draw(seconds, paused = false) {
    let t = Math.min(duration - 0.001, Math.max(0, seconds));
    let index = 0;
    while (index < chapters.length - 1 && t >= chapters[index].seconds)
      t -= chapters[index++].seconds;
    const { label, title, copy, seconds: length, paint } = chapters[index];
    const accent = [mint, lilac, mint, mint, lilac, coral][index];
    // A paused chapter boundary should show its title, even between fades.
    const start = paused || index === 0 ? 1 : ease(t, 0, 0.36);
    const end = paused || index === chapters.length - 1 ? 0 : ramp(t, length - 0.24, 0.24);
    backdrop();
    bar(index, t);
    local(
      0,
      (1 - start) * 22 - end * 16,
      () => {
        rect(72, 169, 35, 4, 2, accent);
        text('0' + (index + 1) + '  /  ' + label.toUpperCase(), 123, 180, 23, accent, 600, mono);
        text(title[0], 68, 281, 76, paper, 700, sans, 657);
        text(title[1], 68, 365, 76, accent, 700, sans, 657);
        copy.forEach((row, i) => text(row, 72, 445 + i * 46, 35, dim, 400, sans, 652));
      },
      start * (1 - end),
    );
    local(762 + 30 * (1 - start), 128, () => paint(t), start * (1 - end));
  }

  function poster() {
    backdrop();
    text('How Sentinel tests sign-in', 68, 176, 53, paper, 700);
    const captions = [
      ['Write the goal', 'Show “Welcome back”', 'and a member avatar.'],
      ['Draft five cases', 'Pair Markdown checks', 'with JSON actions.'],
      ['Verify the draft', 'A hidden avatar must', 'fail the test.'],
      ['Approve and replay', 'Run in three browsers', 'with no model calls.'],
      ['Review a rename', 'Accept “Log in” only', 'for the same button.'],
      ['Keep the checks', '“Access denied” still', 'fails the greeting test.'],
    ];
    captions.forEach(([title, a, b], i) => {
      const color = [mint, lilac, mint, mint, lilac, coral][i];
      local(70 + (i % 3) * 442, 224 + Math.floor(i / 3) * 221, () => {
        rect(0, 0, 416, 201, 21, card, edge);
        text('0' + (i + 1) + ' / ' + chapters[i].label.toUpperCase(), 26, 42, 21, color, 600, mono);
        text(title, 25, 93, 33, paper, 700, sans, 370);
        text(a, 26, 137, 28, dim, 400, sans, 370);
        text(b, 26, 172, 28, dim, 400, sans, 370);
      });
    });
  }

  window.sentinel = { duration, draw, poster };
})();
