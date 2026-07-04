import { Component } from '@angular/core';
import { ProjectPopup } from '../project-popup/project-popup';
import { MathBlock } from '../../components/math-block/math-block';

@Component({
    selector: 'loan-prediction',
    imports: [ ProjectPopup, MathBlock ],
    templateUrl: './loan-prediction.html',
    styleUrl: './loan-prediction.scss'
})
export class LoanPrediction {

}
