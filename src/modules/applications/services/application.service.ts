import { Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { Application, ApplicationCredential } from '../entities';

@Injectable()
export class ApplicationService {
  constructor(
    @InjectRepository(Application) private readonly applications: Repository<Application>,
    @InjectRepository(ApplicationCredential) private readonly credentials: Repository<ApplicationCredential>,
    private readonly dataSource: DataSource,
  ) {}

  async create(slug: string, name: string, clientType: string, expiry: Date | null): Promise<string> {
    return this.dataSource.transaction(async (manager) => {
      const app = manager.create(Application, { slug: slug.toLowerCase(), name, clientType });
      await manager.save(app);
      return this.issueWithManager(manager, app.id, expiry);
    });
  }

  async issue(slug: string, expiry: Date | null): Promise<string> {
    const app = await this.applications.findOne({ where: { slug: slug.toLowerCase(), status: 'active' } });
    if (!app) throw new NotFoundException('Active application not found.');
    return this.issueWithManager(this.dataSource.manager, app.id, expiry);
  }

  async revoke(id: string): Promise<void> { await this.setCredentialDate(id, 'revokedAt'); }

  async expire(id: string): Promise<void> { await this.setCredentialDate(id, 'expiresAt'); }

  async seedDevelopmentApps(): Promise<Array<{ slug: string; apiKey?: string }>> {
    if (process.env.NODE_ENV !== 'development') throw new Error('seed-dev is available only when NODE_ENV=development.');
    const result: Array<{ slug: string; apiKey?: string }> = [];
    for (const [slug, name] of [['postman', 'Postman Development Client'], ['curl', 'cURL Development Client']]) {
      const existing = await this.applications.findOne({ where: { slug } });
      if (existing) { result.push({ slug }); continue; }
      const apiKey = await this.create(slug, name, 'development', null);
      result.push({ slug, apiKey });
    }
    return result;
  }

  private async issueWithManager(manager: EntityManager, applicationId: string, expiry: Date | null): Promise<string> {
    const id = randomUUID();
    const secret = randomBytes(32).toString('base64url');
    const credential = manager.create(ApplicationCredential, {
      id,
      applicationId,
      secretHash: createHash('sha256').update(secret).digest('hex'),
      expiresAt: expiry,
      revokedAt: null,
    });
    await manager.save(credential);
    return `${id}.${secret}`;
  }

  private async setCredentialDate(id: string, field: 'revokedAt' | 'expiresAt'): Promise<void> {
    const credential = await this.credentials.findOne({ where: { id } });
    if (!credential) throw new NotFoundException('Credential not found.');
    const existing = credential[field];
    if (!existing || existing.getTime() > Date.now()) {
      credential[field] = new Date();
      await this.credentials.save(credential);
    }
  }
}
