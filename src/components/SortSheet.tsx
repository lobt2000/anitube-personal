import { LIST_SORT_LABELS, type ListSort } from '../lib/listSort';
import { OptionSheet } from './OptionSheet';

const SORTS = (Object.keys(LIST_SORT_LABELS) as ListSort[]).map((value) => ({
  value,
  label: LIST_SORT_LABELS[value],
}));

type Props = {
  visible: boolean;
  value: ListSort;
  onSelect: (sort: ListSort) => void;
  onClose: () => void;
};

/** Bottom sheet with the list sort options. */
export function SortSheet(props: Props) {
  return <OptionSheet title="Сортування" options={SORTS} {...props} />;
}
