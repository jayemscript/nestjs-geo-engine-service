import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { ApplicationService } from '../modules/applications';

function expiryFrom(args: string[]): Date | null {
  const index = args.indexOf('--expires-at');
  if (index < 0) return null;
  const value = args[index + 1];
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) throw new Error('Provide a valid --expires-at timestamp.');
  return date;
}

async function run(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  try {
    const applications = app.get(ApplicationService);
    if (command === 'create') {
      const [slug, name, clientType] = args;
      if (!slug || !name || !clientType) throw new Error('Usage: app create <slug> <name> <client-type> [--expires-at <timestamp>]');
      console.log(`API key (shown once): ${await applications.create(slug, name, clientType, expiryFrom(args))}`);
    } else if (command === 'issue') {
      const [slug] = args;
      if (!slug) throw new Error('Usage: app issue <slug> [--expires-at <timestamp>]');
      console.log(`API key (shown once): ${await applications.issue(slug, expiryFrom(args))}`);
    } else if (command === 'revoke' || command === 'expire') {
      const [id] = args;
      if (!id) throw new Error(`Usage: app ${command} <credential-id>`);
      await applications[command](id);
      console.log(`Credential ${command}d.`);
    } else if (command === 'seed-dev') {
      for (const result of await applications.seedDevelopmentApps()) {
        if (result.apiKey) console.log(`${result.slug} API key (shown once): ${result.apiKey}`);
        else console.log(`${result.slug} already exists, skipped.`);
      }
    } else throw new Error('Usage: app <create|issue|revoke|expire|seed-dev> ...');
  } finally {
    await app.close();
  }
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Application command failed.');
  process.exitCode = 1;
});
