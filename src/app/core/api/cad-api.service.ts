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
   * @param file                файл .dxf
   * @param invertY             инвертировать ось Y (y → -y) при импорте
   * @param applyUnitConversion переводить координаты из единиц $INSUNITS в метры
   * @param coordOrder          порядок осей в DXF (XYZ / ZXY / ...)
   */
  importDxf(
    file: File,
    invertY: boolean,
    applyUnitConversion: boolean,
    coordOrder: string,
  ): Promise<DxfImportResult> {
    const form = new FormData();
    form.append('file', file);
    form.append('invertY', String(invertY));
    form.append('applyUnitConversion', String(applyUnitConversion));
    form.append('coordOrder', coordOrder);
    return firstValueFrom(this.http.post<DxfImportResult>(`${this.api}/import`, form));
  }
}
