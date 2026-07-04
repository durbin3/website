import { Injectable } from '@angular/core';
import katex, {KatexOptions} from 'katex';

@Injectable({
    providedIn: 'root'
})
export class LatexRenderer {
    renderToString(equation: any, options?: KatexOptions): string {
        return katex.renderToString(equation, options);
    }
}
