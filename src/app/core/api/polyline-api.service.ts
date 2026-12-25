import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Polyline, PolylineRequest } from '../models';

@Injectable({ providedIn: 'root' })
export class PolylineApiService {
  private readonly http = inject(HttpClient);
  private readonly api = `${environment.apiBaseUrl}/polylines`;

  /** URL для GET /api/polylines — используется в httpResource компонента. */
  readonly listUrl = this.api;

  create(r: PolylineRequest): Promise<Polyline> {
    return firstValueFrom(this.http.post<Polyline>(this.api, r));
  }

  update(id: number, r: PolylineRequest): Promise<Polyline> {
    return firstValueFrom(this.http.put<Polyline>(`${this.api}/${id}`, r));
  }

  delete(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.api}/${id}`));
  }
}
