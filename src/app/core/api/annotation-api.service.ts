import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { Annotation } from '../models';

@Injectable({ providedIn: 'root' })
export class AnnotationApiService {
  private readonly http = inject(HttpClient);
  private readonly api = `${environment.apiBaseUrl}/annotations`;

  /** URL для GET /api/annotations — используется в httpResource компонента карты. */
  readonly listUrl = this.api;
}
