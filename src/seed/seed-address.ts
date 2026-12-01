import { AppDataSource } from '../infrastructure/database/data-source';
import { seedPhilippineAddresses } from './address/address-seeder';

async function run(): Promise<void> {
  await AppDataSource.initialize();
  try { await seedPhilippineAddresses(AppDataSource); }
  finally { await AppDataSource.destroy(); }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
