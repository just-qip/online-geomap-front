import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Point, PointRequest, BboxQuery } from '../models';

@Injectable({ providedIn: 'root' })
export class PointApiService {
  private readonly http = inject(HttpClient);
  private readonly api = `${environment.apiBaseUrl}/points`;

  /** URL для GET /bbox — используется в httpResource компонента. */
  bboxUrl(b: BboxQuery): string {
    const p = new URLSearchParams({
      minX: String(b.minX),
      maxX: String(b.maxX),
      minY: String(b.minY),
      maxY: String(b.maxY),
      limit: String(b.limit ?? 5000),
    });
    return `${this.api}/bbox?${p.toString()}`;
  }

  byTile(tx: number, ty: number): Promise<Point[]> {
    return firstValueFrom(this.http.get<Point[]>(`${this.api}/tile/${tx}/${ty}`));
  }

  countByBbox(b: BboxQuery): Promise<number> {
    const p = new URLSearchParams({
      minX: String(b.minX),
      maxX: String(b.maxX),
      minY: String(b.minY),
      maxY: String(b.maxY),
    });
    return firstValueFrom(this.http.get<number>(`${this.api}/bbox/count?${p.toString()}`));
  }

  create(r: PointRequest): Promise<Point> {
    return firstValueFrom(this.http.post<Point>(this.api, r));
  }

  update(id: number, r: PointRequest): Promise<Point> {
    return firstValueFrom(this.http.put<Point>(`${this.api}/${id}`, r));
  }

  delete(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.api}/${id}`));
  }
}
