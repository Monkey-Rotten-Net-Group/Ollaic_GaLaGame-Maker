import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { readStepWork } from '../../lib/step-work';
import { StepWorkView } from './StepWorkView';

describe('StepWorkView', () => {
  it('reads a synopsis as prose and keeps the raw JSON out of sight', () => {
    render(<StepWorkView work={readStepWork('{"synopsis":"陆川在站台等车。"}')} />);
    expect(screen.getByText('陆川在站台等车。')).toBeInTheDocument();
    expect(screen.queryByText(/"synopsis"/)).not.toBeInTheDocument();
  });

  it('shows which planned assets exist in the project', () => {
    const work = readStepWork(
      JSON.stringify({
        assetPlan: [
          {
            id: 'bg',
            kind: 'background',
            targetStem: 'bg_opening',
            prompt: '黄昏时的空教室',
          },
          {
            id: 'fig',
            kind: 'figure',
            targetStem: 'luchuan_default',
            prompt: '站立的青年',
          },
        ],
      }),
    );
    render(<StepWorkView work={work} assetInventory={{ background: ['bg_opening.png'] }} />);
    expect(screen.getByText('bg_opening')).toBeInTheDocument();
    expect(screen.getByText('已有素材')).toBeInTheDocument();
    expect(screen.getByText('缺文件')).toBeInTheDocument();
    expect(screen.getByText('黄昏时的空教室')).toBeInTheDocument();
  });

  it('says when an output cannot be read instead of dumping it', () => {
    render(<StepWorkView work={readStepWork('{"unexpected":1}')} />);
    expect(screen.getByText(/无法直接阅读/)).toBeInTheDocument();
  });

  it('reports a downgraded step as a sample to confirm', () => {
    render(
      <StepWorkView work={readStepWork('{"synopsis":"模板","downgrade":"local-template"}')} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('降级样例');
  });
});
