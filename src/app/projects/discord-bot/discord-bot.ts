import { Component } from '@angular/core';
import { ProjectPopup } from '../project-popup/project-popup';

@Component({
    selector: 'discord-bot',
    imports: [ ProjectPopup ],
    templateUrl: './discord-bot.html',
    styleUrl: './discord-bot.scss'
})
export class DiscordBot {

}
