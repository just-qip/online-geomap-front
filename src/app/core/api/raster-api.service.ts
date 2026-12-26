import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { RasterImage } from '../models';

@Injectable({ providedIn: 'root' })
export class RasterApiService {
  private readonly http = inject(HttpClient);
  private readonly api = `${environment.apiBaseUrl}/rasters`;

  /** URL для GET /api/rasters — используется в httpResource компонента карты. */
  readonly listUrl = this.api;
}
