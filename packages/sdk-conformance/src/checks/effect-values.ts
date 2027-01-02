import type { ControlDecl } from '@ogm/contracts/game';

const number = (widget: { min: number; max: number }) => [widget.min, widget.max];

/**
 * The values that must show somewhere: both ends of a number, every option, two far colours. `undefined` for a control
 * that a picture and a state cannot answer for, such as a sound.
 */
export function effectValues({ widget, default: start }: ControlDecl): unknown[] | undefined {
  switch (widget.kind) {
    case 'slider':
    case 'count':
      return number(widget);
    case 'range':
      return number(widget).map((end) => [end, end]);
    case 'curve':
      return Array.isArray(start) ? number(widget).map((end) => start.map(() => end)) : undefined;
    case 'toggle':
      return [true, false];
    case 'choice':
      return widget.options.map(({ value }) => value);
    case 'choices':
      return [[], widget.options.map(({ value }) => value)];
    case 'color':
      return widget.palette?.length ? widget.palette : ['#ff00ff', '#00ff00'];
    case 'looks':
      return [{ [`group:${widget.kinds[0]!.group}`]: { tint: '#2f6bff' } }];
    default:
      return undefined;
  }
}
