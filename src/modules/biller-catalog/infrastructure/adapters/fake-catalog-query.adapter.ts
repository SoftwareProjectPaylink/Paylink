import { CatalogQuery, CatalogService } from '../../domain/ports/catalog-query.port';

/** In-memory CatalogQuery fake for unit tests. */
export class FakeCatalogQueryAdapter implements CatalogQuery {
  private readonly services = new Map<string, CatalogService>();

  public setService(billerCode: string, service: CatalogService): void {
    this.services.set(billerCode.toUpperCase(), { ...service });
  }

  public clear(): void {
    this.services.clear();
  }

  public async getService(billerCode: string): Promise<CatalogService | undefined> {
    const service = this.services.get(billerCode.toUpperCase());
    return service ? { ...service } : undefined;
  }
}
