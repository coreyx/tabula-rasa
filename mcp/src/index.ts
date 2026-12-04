/** Entry point of the bundled connector: runs the command named on the command line. */
import { main } from './cli';

void main(process.argv.slice(2)).catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
