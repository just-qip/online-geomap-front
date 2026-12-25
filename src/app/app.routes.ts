import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./layout/layout.component').then((m) => m.LayoutComponent),
    children: [
      {
        path: '',
        redirectTo: 'map',
        pathMatch: 'full',
      },
      {
        path: 'map',
        loadComponent: () => import('./pages/map/map.component').then((m) => m.MapComponent),
        title: 'Карта',
      },
      {
        path: 'dxf-import',
        loadComponent: () =>
          import('./pages/dxf-import/dxf-import.component').then((m) => m.DxfImportComponent),
        title: 'Импорт DXF',
      },
      {
        path: 'point-import',
        loadComponent: () =>
          import('./pages/point-import/point-import.component').then((m) => m.PointImportComponent),
        title: 'Импорт точек',
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
