export type Generated<T> = T
export type ColumnType<S, _I = S, _U = S> = S
export type Selectable<T> = { [K in keyof T]: T[K] }
export type Insertable<T> = { [K in keyof T]: T[K] }
export type Updateable<T> = Partial<{ [K in keyof T]: T[K] }>
