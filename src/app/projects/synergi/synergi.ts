import { Component } from '@angular/core';
import { ProjectPopup } from "../project-popup/project-popup";
import { Project } from '../project';

@Component({
    selector: 'app-synergi',
    imports: [ProjectPopup],
    templateUrl: './synergi.html',
    styleUrl: './synergi.scss',
})
export class Synergi extends Project {}
