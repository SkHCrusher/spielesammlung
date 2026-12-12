import { describe, test } from 'node:test';
import { createRoom, phone, startGame } from './setup.js';

const OUT = '/tmp/claude-0/s/449150106875/scratchpad';
const games = (process.env.GAMES ?? 'wuerfel,einundzwanzig,muenzschieber,schiffe,flickenland,stichelei,inselflucht').split(',');
describe('Klappmodus-Bilder', () => {
  for (const game of games) {
    test(game, async () => {
      const page = await phone({ viewport: { width: 703, height: 1000 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
      await page.addInitScript(() => localStorage.setItem('fold', 'on'));
      await createRoom(page, 'Anna', 'solo', game);
      await startGame(page);
      await page.waitForTimeout(2500);
      await page.evaluate(() => {
        const line = document.createElement('div');
        line.style.cssText = 'position:fixed;left:0;right:0;top:50%;height:2px;background:red;z-index:99;pointer-events:none';
        document.body.append(line);
      });
      await page.screenshot({ path: `${OUT}/fold-${game}.png` });
      console.log(game, page.errors);
    });
  }
});
