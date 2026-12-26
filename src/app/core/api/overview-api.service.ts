import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Overview } from '../models';

@Injectable({ providedIn: 'root' })
export class OverviewApiService {
  private readonly http = inject(HttpClient);
  private readonly api = `${environment.apiBaseUrl}/overview`;

  /** URL для GET /api/overview — используется в httpResource компонента карты. */
  readonly listUrl = `${this.api}?limit=10`;

  /** Обзорная информация (самые плотные тайлы + общие границы данных). */
  getOverview(limit = 10): Promise<Overview> {
    return firstValueFrom(this.http.get<Overview>(`${this.api}?limit=${limit}`));
  }
}
