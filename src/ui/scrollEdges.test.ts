// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { watchScrollEdges } from './scrollEdges';

it('says on which side more is out of sight', () => {
  const el = document.createElement('div');
  Object.defineProperties(el, { clientHeight: { value: 100 }, scrollHeight: { value: 250 } });
  const marks = () => ['above', 'below'].filter((side) => el.hasAttribute(`data-more-${side}`));
  const at = (top: number) => {
    el.scrollTop = top;
    el.dispatchEvent(new Event('scroll'));
    return marks();
  };
  const stop = watchScrollEdges(el);
  expect(marks()).toEqual(['below']);
  expect(at(60)).toEqual(['above', 'below']);
  expect(at(150)).toEqual(['above']);
  expect(at(0)).toEqual(['below']);
  stop();
  expect(at(150)).toEqual(['below']);
});
