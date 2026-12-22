import type { Command } from '@veka/protocol';

type WithoutMeta<C> = C extends Command ? Omit<C, 'id' | 'turn'> : never;

/** Команда без служебных полей: номер и ход подставляет отправитель. */
export type CommandInput = WithoutMeta<Command>;
export type SendCommand = (cmd: CommandInput) => string | null;
