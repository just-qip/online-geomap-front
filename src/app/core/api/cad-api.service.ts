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
   *
   * @param file    файл .dxf
   * @param invertY инвертировать ось Y (y → -y) при импорте
   */
  importDxf(file: File, invertY: boolean): Promise<DxfImportResult> {
    const form = new FormData();
    form.append('file', file);
    form.append('invertY', String(invertY));
    return firstValueFrom(this.http.post<DxfImportResult>(`${this.api}/import`, form));
  }
}
