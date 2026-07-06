import { Component, Input, AfterViewChecked, ViewChild, ElementRef, inject, signal, ViewEncapsulation } from '@angular/core';
import { LatexRenderer } from '../../services/latex-renderer';
import { SafeHtmlPipe } from '../../pipes/safe-html.pipe';

@Component({
    selector: 'math-block',
    standalone: true,
    imports: [SafeHtmlPipe],
    templateUrl: './math-block.html',
    styleUrl: './math-block.scss',
})
export class MathBlock implements AfterViewChecked {
    private latexRenderer = inject(LatexRenderer);
    @ViewChild('source') sourceElement!: ElementRef;

    renderedMath = signal<string>('');
    hasRendered = signal<boolean>(false);

    ngAfterViewChecked() {
        // Only render once to avoid infinite loops
        if (this.hasRendered()) return;
        
        // Get text content from the source span
        const latexContent = this.sourceElement?.nativeElement?.textContent?.trim() || '';
        
        if (latexContent) {
            try {
                this.renderedMath.set(this.latexRenderer.renderToString(latexContent, {
                    displayMode: true,
                    output: 'mathml', // only render the latex component, not the html approximation
                    throwOnError: true
                }));
                this.hasRendered.set(true);
            } catch (error) {
                this.renderedMath.set(`<div class="math-error">LaTeX Error: ${error}</div>`);
                this.hasRendered.set(true);
            }
        }
    }
}
