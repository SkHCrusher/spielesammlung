import { createGameServer } from './app.js';
import { warmUp } from './games/muenzschieber/game.js';

const PORT = Number(process.env.PORT ?? 3000);
const { httpServer, io, saves } = createGameServer();

httpServer.listen(PORT, () => {
  console.log(`Spielesammlung läuft auf Port ${PORT}`);
  // Münzschieber: Startaufstellung jetzt rechnen statt beim ersten Spielstart
  setImmediate(warmUp);
});

function shutdown(): void {
  io.close();
  // Letzte Spielstände noch fertig schreiben
  httpServer.close(() => void saves.flush().finally(() => process.exit(0)));
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
