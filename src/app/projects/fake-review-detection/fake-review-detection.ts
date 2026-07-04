import { Component } from '@angular/core';
import { ProjectPopup } from '../project-popup/project-popup';
import { MathBlock } from '../../components/math-block/math-block';

@Component({
    selector: 'fake-review-detection',
    imports: [ ProjectPopup, MathBlock ],
    templateUrl: './fake-review-detection.html',
    styleUrl: './fake-review-detection.scss'
})
export class FakeReviewDetection {

}
