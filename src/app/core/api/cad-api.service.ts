import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { DxfImportResult } from '../models';

@Injectable({ providedIn: 'root' })
export class CadApiService {
  private readonly http = inject(HttpClient);
  private readonly api = `${environment.apiBaseUrl}/cad`;

  /**
   * Загрузить DXF-файл на сервер.
   * Ожидает ответа вида {@code { points, polylines, warnings }}.
   */
  importDxf(file: File): Promise<DxfImportResult> {
    const form = new FormData();
    form.append('file', file);
    return firstValueFrom(this.http.post<DxfImportResult>(`${this.api}/import`, form));
  }
}
