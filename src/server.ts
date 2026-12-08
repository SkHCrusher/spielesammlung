import { createGameServer } from './app.js';

const PORT = Number(process.env.PORT ?? 3000);
const { httpServer, io } = createGameServer();

httpServer.listen(PORT, () => {
  console.log(`Spielesammlung läuft auf Port ${PORT}`);
});

function shutdown(): void {
  io.close();
  httpServer.close(() => process.exit(0));
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
