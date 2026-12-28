import { useEffect, useRef, type ComponentRef } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import type { FilterCounts } from '../db/database';
import { LIST_FILTERS, type ListFilter } from '../lib/listFilter';
import { spacing } from '../theme';
import { Chip } from './Chip';

const PEEK = spacing.xl;

type Props = {
  value: ListFilter;
  /** null until counted: the chips show without numbers. */
  counts: FilterCounts | null;
  onSelect: (filter: ListFilter) => void;
};

/** The row of list filters; keeps the selected one in view. */
export function FilterBar({ value, counts, onSelect }: Props) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const chips = useRef(new Map<ListFilter, { x: number; width: number }>());
  const view = useRef({ x: 0, width: 0 });
  /** Keep the picked chip in view while the row settles, until the user scrolls it. */
  const follow = useRef(true);

  /** Scroll only as far as needed, with a bit of the next chip showing that there is more. */
  const reveal = (key: ListFilter) => {
    const chip = chips.current.get(key);
    if (!chip || !view.current.width) return;
    const left = chip.x - PEEK;
    const right = chip.x + chip.width + PEEK - view.current.width;
    if (left < view.current.x) scroll.current?.scrollTo({ x: Math.max(0, left) });
    else if (right > view.current.x) scroll.current?.scrollTo({ x: right });
  };

  // The saved filter arrives after the first layout; later ones are taps.
  useEffect(() => {
    follow.current = true;
    reveal(value);
  }, [value]);

  return (
    <ScrollView
      ref={scroll}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.bar}
      scrollEventThrottle={32}
      onScrollBeginDrag={() => {
        follow.current = false;
      }}
      onScroll={(event) => {
        view.current.x = event.nativeEvent.contentOffset.x;
      }}
      onLayout={(event) => {
        view.current.width = event.nativeEvent.layout.width;
        reveal(value);
      }}
      contentContainerStyle={styles.content}
    >
      {LIST_FILTERS.map(({ key, label }) => {
        const count = counts?.[key];
        return (
          <Chip
            key={key}
            label={count ? `${label} ${count}` : label}
            active={key === value}
            onPress={() => onSelect(key)}
            onLayout={(event) => {
              const { x, width } = event.nativeEvent.layout;
              chips.current.set(key, { x, width });
              // Runs again when the numbers arrive and make the chips wider.
              if (key === value && follow.current) reveal(key);
            }}
          />
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexGrow: 0,
    flexShrink: 0,
    marginBottom: spacing.sm,
  },
  content: {
    gap: spacing.sm,
    alignItems: 'center',
    paddingRight: spacing.sm,
  },
});
