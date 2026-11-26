export function drawOffice(canvas, activity = {}) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const rect = (x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };

  const stone = ['#303645', '#282f3e', '#353a48', '#3a3c49'];
  const wood = ['#59404e', '#674553', '#734d53', '#60434e'];
  const tiles = ['#35424a', '#3a464f', '#3d4b53', '#394450'];
  const plum = ['#40354c', '#4a3953', '#44364e', '#463950'];
  const wall = '#20212c';
  const trim = '#b09ac5';
  const light = '#d5fc94';
  const violet = '#b195f5';
  const teal = '#73dfcc';

  function floor(x, y, w, h, palette, board = false) {
    rect(x, y, w, h, palette[0]);
    const tileW = board ? 30 : 15;
    const tileH = board ? 8 : 15;
    for (let row = 0; row * tileH < h; row++) {
      const dy = row * tileH;
      for (let col = 0; col * tileW < w; col++) {
        const dx = col * tileW;
        const seed = (row * 61 + col * 97 + row * col * 29) % 23;
        rect(x + dx, y + dy, Math.min(tileW - 1, w - dx), Math.min(tileH - 1, h - dy), palette[seed % palette.length]);
        if (dx + 10 < w && dy + 6 < h) rect(x + dx + 3 + seed % 4, y + dy + 3, 4, 1, palette[(seed + 1) % palette.length]);
      }
    }
  }

  function room(x, y, palette, board) {
    rect(x - 3, y - 3, 144, 105, wall);
    floor(x, y + 9, 138, 89, palette, board);
    rect(x, y, 138, 11, '#4a4359');
    rect(x, y, 138, 2, trim);
    rect(x, y + 9, 138, 2, '#292637');
    rect(x, y + 12, 3, 86, '#242332');
    rect(x + 135, y + 12, 3, 86, '#272637');
  }

  function opening(x, y, horizontal = true) {
    const w = horizontal ? 24 : 6;
    const h = horizontal ? 6 : 23;
    rect(x, y, w, h, '#47465a');
    rect(x, y, horizontal ? 1 : w, horizontal ? h : 1, trim);
    rect(x + w - (horizontal ? 1 : w), y + h - (horizontal ? h : 1), horizontal ? 1 : w, horizontal ? h : 1, trim);
  }

  function window(x, y, w, color) {
    rect(x - 2, y - 2, w + 4, 13, '#212330');
    rect(x, y, w, 9, '#354753');
    rect(x + 2, y + 1, w - 4, 3, color);
    rect(x + (w >> 1), y, 2, 9, '#222936');
    rect(x, y + 8, w, 2, '#8b809d');
  }

  function plant(x, y) {
    rect(x - 6, y + 5, 14, 6, '#1e222c');
    rect(x - 4, y, 8, 10, '#734e50');
    rect(x - 6, y - 5, 12, 6, '#35684e');
    rect(x - 3, y - 9, 6, 11, '#599966');
    rect(x - 9, y - 3, 7, 3, '#467c57');
    rect(x + 1, y - 5, 8, 4, '#63a56e');
    rect(x - 2, y + 2, 4, 1, '#ad7e70');
  }

  function monitor(x, y, w = 19, color = teal) {
    rect(x, y, w, 13, '#222330');
    rect(x + 2, y + 2, w - 4, 8, '#385064');
    rect(x + 4, y + 4, w - 9, 1, color);
    rect(x + 4, y + 7, Math.max(3, w - 13), 1, '#9fb4c7');
    rect(x + (w >> 1) - 1, y + 13, 3, 3, '#20212b');
    rect(x + (w >> 1) - 4, y + 16, 9, 2, '#282634');
  }

  function desk(x, y, width, color) {
    rect(x + 1, y + 3, width + 3, 19, '#272333');
    rect(x, y, width, 15, color);
    rect(x, y + 2, width, 2, '#ad8290');
    rect(x, y + 14, width, 3, '#423447');
    rect(x + 8, y + 9, 12, 4, '#3d3649');
    rect(x + 10, y + 10, 8, 1, '#8f879c');
    rect(x + width - 9, y + 8, 3, 4, '#dad4cc');
  }

  function chair(x, y, color = '#55516f') {
    rect(x - 1, y + 3, 13, 11, '#272636');
    rect(x, y, 10, 10, color);
    rect(x + 1, y + 1, 8, 2, '#867b9c');
    rect(x + 4, y + 10, 2, 4, '#242331');
    rect(x, y + 13, 10, 2, '#262534');
  }

  function agent(x, y, color, working) {
    rect(x - 2, y + 12, 15, 5, '#282639');
    rect(x + 1, y, 9, 7, '#282938');
    rect(x + 2, y + 1, 7, 3, color);
    rect(x + 4, y + 3, 1, 1, '#282938');
    rect(x + 7, y + 3, 1, 1, '#282938');
    rect(x, y + 7, 11, 6, color);
    rect(x + 2, y + 12, 2, 4, '#242635');
    rect(x + 7, y + 12, 2, 4, '#242635');
    if (working) {
      rect(x + 9, y - 4, 5, 5, '#2d453d');
      rect(x + 10, y - 3, 3, 3, light);
    }
  }

  function rack(x, y, color) {
    rect(x + 3, y + 3, 22, 28, '#222535');
    rect(x, y, 21, 28, '#363c50');
    rect(x, y, 21, 2, '#6b7189');
    for (let row = 0; row < 4; row++) {
      const dy = y + 4 + row * 6;
      rect(x + 2, dy, 17, 4, '#232737');
      rect(x + 4, dy + 1, 3, 2, color);
      rect(x + 10, dy + 1, 6, 1, '#7f7a91');
    }
  }

  rect(0, 0, 360, 278, '#12121b');
  rect(6, 7, 348, 266, '#1c1c29');
  rect(9, 9, 342, 260, '#514b62');
  rect(11, 11, 338, 256, '#262639');
  floor(15, 15, 330, 248, stone);
  for (let y = 27; y < 248; y += 21) rect(177, y, 6, 1, '#53516a');
  for (let x = 38; x < 336; x += 24) rect(x, 137, 8, 1, '#514e65');
  room(24, 24, wood, true);
  room(198, 24, tiles, false);
  room(24, 154, plum, false);
  room(198, 154, wood, true);
  opening(89, 120);
  opening(248, 120);
  opening(89, 150);
  opening(248, 150);
  opening(166, 104, false);
  opening(188, 156, false);

  window(65, 27, 38, '#987ab1');
  window(107, 27, 24, '#a18cb6');
  rect(52, 53, 85, 42, '#443e63');
  rect(57, 57, 75, 34, '#5f4c73');
  rect(59, 59, 71, 30, '#554766');
  desk(64, 63, 54, '#9b6875');
  monitor(76, 51, 25, violet);
  chair(94, 85);
  plant(146, 61);
  plant(38, 50);
  rect(36, 82, 13, 19, '#584763');
  rect(37, 83, 11, 3, '#8d728d');

  window(224, 27, 84, '#6eabc0');
  rack(208, 46, teal);
  rack(305, 46, light);
  desk(242, 60, 52, '#8d7286');
  monitor(251, 48, 20, teal);
  monitor(274, 50, 16, violet);
  chair(250, 86, '#485b77');
  chair(275, 86, '#485b77');
  rect(302, 88, 21, 12, '#28414c');
  rect(305, 90, 14, 1, teal);
  rect(305, 94, 8, 1, '#8395af');
  plant(227, 88);

  window(71, 157, 39, '#aa86bc');
  rect(43, 179, 24, 41, '#2c263b');
  rect(45, 182, 3, 35, violet);
  rect(63, 182, 2, 35, violet);
  rect(48, 183, 14, 31, '#655584');
  desk(94, 193, 43, '#715d84');
  monitor(105, 180, 23, violet);
  chair(108, 215);
  rect(73, 182, 11, 19, '#29263c');
  rect(75, 185, 7, 10, '#8393b0');
  rect(77, 194, 3, 1, teal);
  plant(143, 179);

  window(226, 157, 74, '#ad879c');
  desk(221, 186, 47, '#946375');
  desk(276, 186, 47, '#946375');
  monitor(229, 174, 23, violet);
  monitor(291, 174, 23, teal);
  chair(241, 207);
  chair(300, 207);
  agent(227, 207, violet, activity.codex);
  agent(285, 207, teal, activity.antigravity);
  plant(211, 179);
  rect(212, 231, 107, 2, '#886476');

  rect(166, 255, 28, 12, '#4c485d');
  rect(168, 254, 24, 3, '#9083a6');
  rect(175, 252, 10, 2, light);
  rect(14, 14, 1, 248, '#4d465c');
  rect(345, 14, 1, 248, '#4d465c');
}
