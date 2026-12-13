import { useState } from 'react';

import { Icon } from '../../../../components/Icon';
import { GlassChoice, GlassOption, GlassPictureChoice } from '../../../../components/glass';
import { Row } from './shared';

export function OptionDemo() {
  const [picked, setPicked] = useState('rpg');
  return (
    <Row>
      {(['rpg', 'puzzle', 'racing'] as const).map((name) => (
        <GlassOption
          key={name}
          label={name === 'rpg' ? 'RPG' : name[0]!.toUpperCase() + name.slice(1)}
          icon={<Icon name={name === 'rpg' ? 'edit' : `ng-${name}`} />}
          selected={picked === name}
          accent="create"
          onClick={() => setPicked(name)}
        />
      ))}
    </Row>
  );
}

export function ChoiceDemo() {
  const [picked, setPicked] = useState('A');
  return (
    <div className="ui-demo-stack">
      {['A', 'B', 'C'].map((letter) => (
        <GlassChoice
          key={letter}
          aria-label={`Option ${letter}`}
          letter={letter}
          selected={picked === letter}
          onClick={() => setPicked(letter)}
        >
          <img src="/proto/art/goblin-fight.webp" alt="" />
        </GlassChoice>
      ))}
    </div>
  );
}

export function PictureChoiceDemo() {
  const [picked, setPicked] = useState('dusk');
  return (
    <div className="ui-demo-row">
      {['dusk', 'dawn'].map((id) => (
        <GlassPictureChoice
          key={id}
          label={id === 'dusk' ? 'Cooler dusk' : 'Warm dawn'}
          media={<img src="/proto/art/goblin-fight.webp" alt="" />}
          detail={id === 'dawn' ? "Builder's pick" : undefined}
          selected={picked === id}
          onClick={() => setPicked(id)}
        />
      ))}
    </div>
  );
}
