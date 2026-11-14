import * as engine from '../dist/index.js';

const { createDiagram } = engine;

const example = `flowchart LR
    A["Start"] --> B{"Ready?"}
    B -->|Yes| C("Done")
    B -->|No| D[("Queue")]
    D --> A`;

const diagram = createDiagram(document.querySelector('#diagram'), { source: example });

const direction = document.querySelector('#direction');
direction.addEventListener('click', () => {
  const vertical = diagram.split.getDirection() === 'horizontal';
  diagram.split.setDirection(vertical ? 'vertical' : 'horizontal');
  direction.textContent = vertical ? '좌우로 보기' : '위아래로 보기';
});
document.querySelector('#reset').addEventListener('click', () => diagram.setSource(example));

// For browser checks.
Object.assign(window, { diagram, engine });
