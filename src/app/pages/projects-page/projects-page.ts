import { Component } from '@angular/core';
import { ProjectPreview } from '../../projects/project-preview/project-preview';
import { Project } from '../../projects/project';
import { Srgan } from '../../projects/srgan/srgan';
import { Harmony } from '../../projects/harmony/harmony';
import { AlgoTrading } from '../../projects/algo-trading/algo-trading';
import { LoanPrediction } from '../../projects/loan-prediction/loan-prediction';
import { FakeReviewDetection } from '../../projects/fake-review-detection/fake-review-detection';
import { MidiFileParser } from '../../projects/midi-file-parser/midi-file-parser';
import { MusicGenerator } from '../../projects/music-generator/music-generator';
import { MlTrainingOptimization } from '../../projects/ml-training-optimization/ml-training-optimization';
import { ConwaysGameOfLife } from '../../projects/conways-game-of-life/conways-game-of-life';
import { DiscordBot } from '../../projects/discord-bot/discord-bot';
import { RockPaperScissors } from '../../projects/rock-paper-scissors/rock-paper-scissors';
import { Synergi } from '../../projects/synergi/synergi';

@Component({
    selector: 'app-projects-page',
    imports: [ProjectPreview],
    templateUrl: './projects-page.html',
    styleUrl: './projects-page.scss',
})
export class ProjectsPage {
    projectList: { title: string; description: string, projectComponent?: typeof Project }[] = [
        {
            title: 'Harmonic Extension',
            description:
                'Using AI to listen to human-played melodies and add complex, but still musically correct, harmonies.',
            projectComponent: Harmony
        },
        {
            title: 'Algorithmic Trading',
            description:
                'Utilizing Modern Portfolio Theory and data science methods to create a python based algorithmic trader.',
            projectComponent: AlgoTrading
        },
        {
            title: 'Image Enhancing',
            description: 'Making AI models compete in real time to enhance the clarity of images.',
            projectComponent: Srgan
        },
        {
            title: 'Collaborative Code Editor',
            description: 'Web-based real-time collaborative code editor with github-integration.',
            projectComponent: Synergi
        },
        {
            title: 'ML Training Optimization',
            description: 'Improving the both the training speed and model accuracy on Deep Learning models used in cross-drug interaction prediction.',
            projectComponent: MlTrainingOptimization
        },
        {
            title: 'Loan Repayment Prediction',
            description:
                'Estimating the probability of loan defaults using Gradient Boosted Decision Trees.',
            projectComponent: LoanPrediction
        },
        {
            title: 'Fake Review Detection',
            description:
                'Using natural language processing techniques to decide whether online reviews were fake or genuine.',
            projectComponent: FakeReviewDetection
        },
        {
            title: 'Midi File Parser',
            description: 'Custom MIDI parser with a UI to allow for modifications to MIDI files.',
            projectComponent: MidiFileParser
        },
        {
            title: 'Music Generator',
            description:
                'Generating complex melodies and rhythms of various time signatures, keys, lengths, and chord progressions.',
            projectComponent: MusicGenerator
        },
        {
            title: "Conway's Game of Life",
            description: 'Personal implementation of a classic theoretical evolution simulation',
            projectComponent: ConwaysGameOfLife
        },
        {
            title: 'Discord Bot',
            description:
                'A persistent assistant to listen for references to key phrases and respond with relevant images.',
            projectComponent: DiscordBot
        },
        {
            title: 'Rock Paper Scissors',
            description: 'The first project I ever made, starting me on my technological journey',
            projectComponent: RockPaperScissors
        },
    ];
}
