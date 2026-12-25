import { Component, inject } from '@angular/core';
import { RouterModule } from '@angular/router';

import pkg from '../../../package.json';

@Component({
  selector: 'app-layout',
  imports: [RouterModule],
  templateUrl: './layout.component.html',
  styleUrl: './layout.component.scss',
})
export class LayoutComponent {
  readonly version = pkg.version;
}
