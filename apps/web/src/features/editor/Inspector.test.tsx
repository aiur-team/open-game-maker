import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DesignDocSchema, type ControlDecl, type DesignDoc } from '@ogm/contracts/browser';

import { Inspector } from './Inspector';

const skeletonA = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const skeletonB = 'e_01BX5ZZKBKACTAV9WEVGEMMVS0';

function doc(): DesignDoc {
  return DesignDocSchema.parse({
    schemaVersion: 1,
    globals: { 'world.night': false },
    entities: {
      [skeletonA]: {
        id: skeletonA,
        prefab: 'skeleton',
        level: 'crypt',
        origin: 'build',
        props: { 'enemy.fast': false, 'enemy.kind': 'guard', 'enemy.count': 1 },
      },
      [skeletonB]: {
        id: skeletonB,
        prefab: 'skeleton',
        level: 'crypt',
        origin: 'build',
        props: { 'enemy.fast': false },
      },
    },
  });
}

function control(overrides: Partial<ControlDecl>): ControlDecl {
  return {
    id: 'enemy.fast',
    label: 'Fast',
    scope: 'instance',
    path: '/props/enemy.fast',
    widget: { kind: 'toggle' },
    default: false,
    ...overrides,
  } as ControlDecl;
}

afterEach(cleanup);

describe('Inspector', () => {
  it('opens the selected entity asset slot with its value and target', () => {
    const onPickAsset = vi.fn();
    const value = { id: 't3:game/attack', clip: 'Slash' };
    const design = doc();
    design.entities[skeletonA]!.props['enemy.attack'] = value;
    render(
      <Inspector
        doc={design}
        selectedIds={[skeletonA]}
        controls={[
          control({
            id: 'enemy.attack',
            label: 'Attack',
            widget: { kind: 'asset', assetKind: 'animation' },
            default: value,
          }),
        ]}
        onCommand={vi.fn()}
        onPickAsset={onPickAsset}
      />,
    );
    const opener = screen.getByRole('button', { name: 'Attack' });
    fireEvent.click(opener);
    expect(onPickAsset).toHaveBeenCalledWith(expect.objectContaining({ value, targets: [skeletonA] }), opener);
  });
  it('labels instance and prefab scopes and targets the correct entities', () => {
    const onCommand = vi.fn();
    render(
      <Inspector
        doc={doc()}
        selectedIds={[skeletonA]}
        controls={[
          control({ id: 'enemy.fast', label: 'This fast', scope: 'instance' }),
          control({ id: 'enemy.alert', label: 'All alert', scope: 'prefab' }),
        ]}
        onCommand={onCommand}
      />,
    );

    expect(screen.getByText('This skeleton')).toBeVisible();
    expect(screen.getByText('All skeletons')).toBeVisible();
    fireEvent.click(screen.getByRole('switch', { name: 'All alert' }));

    expect(onCommand).toHaveBeenCalledWith({
      op: 'set',
      control: 'enemy.alert',
      targets: [skeletonA, skeletonB],
      value: true,
    });
  });

  it('uses segmented buttons for four choices and a select for five', () => {
    render(
      <Inspector
        doc={doc()}
        selectedIds={[skeletonA]}
        controls={[
          control({
            id: 'enemy.kind',
            label: 'Kind',
            widget: {
              kind: 'choice',
              options: ['guard', 'archer', 'mage', 'knight'].map((value) => ({ value, label: value })),
            },
          }),
          control({
            id: 'enemy.voice',
            label: 'Voice',
            widget: {
              kind: 'choice',
              options: ['one', 'two', 'three', 'four', 'five'].map((value) => ({ value, label: value })),
            },
          }),
        ]}
        onCommand={vi.fn()}
      />,
    );

    expect(screen.getByRole('group', { name: 'Kind' })).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Voice' })).toBeVisible();
  });

  it('validates instance-count placement and shows the rejection without setting a scalar', async () => {
    const onCommand = vi.fn();
    const onInstanceCount = vi.fn().mockResolvedValue({ ok: false, reason: 'That tile is blocked.' });
    render(
      <Inspector
        doc={doc()}
        selectedIds={[skeletonA]}
        controls={[
          control({
            id: 'enemy.count',
            label: 'Count',
            scope: 'prefab',
            widget: { kind: 'count', min: 1, max: 3, semantics: 'instances' },
          }),
        ]}
        onCommand={onCommand}
        onInstanceCount={onInstanceCount}
      />,
    );

    expect(screen.getByText('2')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Increase Count' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That tile is blocked.');
    expect(onInstanceCount).toHaveBeenCalledWith({
      direction: 1,
      prefab: 'skeleton',
      targetIds: [skeletonA, skeletonB],
    });
    expect(onCommand).not.toHaveBeenCalled();
  });

  it('builds every control from the UI library and keeps exact values', () => {
    const onCommand = vi.fn();
    const design = doc();
    design.entities[skeletonA]!.props['enemy.speed'] = 0.35;
    const { container } = render(
      <Inspector
        doc={design}
        selectedIds={[skeletonA]}
        controls={[
          control({ id: 'enemy.fast', label: 'Fast' }),
          control({
            id: 'enemy.speed',
            label: 'Speed',
            widget: { kind: 'slider', min: 0, max: 2, step: 0.05 },
            default: 1,
          }),
          control({
            id: 'enemy.kind',
            label: 'Kind',
            widget: { kind: 'choice', options: ['guard', 'archer'].map((value) => ({ value, label: value })) },
          }),
          control({
            id: 'enemy.voice',
            label: 'Voice',
            widget: {
              kind: 'choice',
              options: ['one', 'two', 'three', 'four', 'five'].map((value) => ({ value, label: value })),
            },
            default: 'one',
          }),
          control({ id: 'enemy.name', label: 'Name', widget: { kind: 'text', maxLength: 12 }, default: 'Bones' }),
          control({
            id: 'enemy.count',
            label: 'Count',
            widget: { kind: 'count', min: 0, max: 5, semantics: 'param' },
            default: 1,
          }),
          control({
            id: 'enemy.attack',
            label: 'Attack',
            widget: { kind: 'asset', assetKind: 'animation' },
            default: null,
          }),
        ]}
        onCommand={onCommand}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onPickAsset={vi.fn()}
      />,
    );

    expect(screen.getByRole('switch', { name: 'Fast' })).toHaveClass('ogm-glass-switch');
    const speed = screen.getByRole('slider', { name: 'Speed' });
    expect(speed).toHaveClass('ogm-glass-slider');
    expect(speed).toHaveValue('0.35');
    fireEvent.change(speed, { target: { value: '1.45' } });
    expect(onCommand).toHaveBeenLastCalledWith({
      op: 'set',
      control: 'enemy.speed',
      targets: [skeletonA],
      value: 1.45,
    });
    expect(screen.getByRole('group', { name: 'Kind' })).toHaveClass('ogm-glass-segmented');
    fireEvent.click(screen.getByRole('button', { name: 'archer' }));
    expect(onCommand).toHaveBeenLastCalledWith({
      op: 'set',
      control: 'enemy.kind',
      targets: [skeletonA],
      value: 'archer',
    });
    expect(screen.getByRole('combobox', { name: 'Voice' }).parentElement).toHaveClass('ogm-glass-select');
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveClass('ogm-glass-input');
    expect(screen.getByRole('button', { name: 'Increase Count' })).toHaveClass('ogm-glass-orb');
    for (const name of ['Attack', 'Copy', 'Remove']) {
      expect(screen.getByRole('button', { name })).toHaveClass('ogm-glass-button');
    }
    expect(container.querySelectorAll('button:not(.ogm-glass-button, .ogm-glass-orb, .ogm-glass-switch)')).toHaveLength(
      [...container.querySelectorAll('.ogm-glass-segmented > button')].length,
    );
    expect(container.querySelectorAll('input:not(.ogm-glass-slider, .ogm-glass-input)')).toHaveLength(0);
  });

  it('exposes copy and remove as selected-entity actions', () => {
    const onDelete = vi.fn();
    const onDuplicate = vi.fn();
    render(
      <Inspector
        doc={doc()}
        selectedIds={[skeletonA]}
        controls={[]}
        onCommand={vi.fn()}
        onDelete={onDelete}
        onDuplicate={onDuplicate}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onDuplicate).toHaveBeenCalledWith(skeletonA);
    expect(onDelete).toHaveBeenCalledWith(skeletonA);
  });
});
