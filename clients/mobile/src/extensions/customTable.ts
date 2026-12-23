import { Table } from '@tiptap/extension-table'
import { findParentNodeClosestToPos } from '@tiptap/core'
import { updateColumns } from '@tiptap/extension-table'

export type TableWidth = 'auto' | '50' | '75' | '100'
export type TableBorderStyle = 'default' | 'borderless' | 'rows-only' | 'outer-only'
export type TableAlignment = 'left' | 'center'

export interface TableStyleAttrs {
    tableWidth?: TableWidth
    tableStyle?: TableBorderStyle
    tableAlign?: TableAlignment
    zebraRows?: boolean
    compactMode?: boolean
}

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        customTable: {
            setTableStyle: (attrs: TableStyleAttrs) => ReturnType
        }
    }
}

/**
 * Custom TableView that syncs data-* style attributes onto the DOM <table> element.
 * TipTap's built-in TableView creates the DOM directly and ignores renderHTML attributes,
 * so we must apply them ourselves.
 */
class StyledTableView {
    node: any
    cellMinWidth: number
    dom: HTMLElement
    table: HTMLTableElement
    colgroup: HTMLTableColElement
    contentDOM: HTMLElement

    constructor(node: any, cellMinWidth: number) {
        this.node = node
        this.cellMinWidth = cellMinWidth
        this.dom = document.createElement('div')
        this.dom.className = 'tableWrapper'
        this.table = this.dom.appendChild(document.createElement('table'))
        this.colgroup = this.table.appendChild(document.createElement('colgroup')) as unknown as HTMLTableColElement
        updateColumns(node, this.colgroup, this.table, cellMinWidth)
        this.contentDOM = this.table.appendChild(document.createElement('tbody'))
        this.applyStyleAttributes(node)
    }

    update(node: any) {
        if (node.type !== this.node.type) {
            return false
        }
        this.node = node
        updateColumns(node, this.colgroup, this.table, this.cellMinWidth)
        this.applyStyleAttributes(node)
        return true
    }

    ignoreMutation(mutation: MutationRecord | { type: 'selection'; target: Node }) {
        return (
            mutation.type === 'attributes' &&
            (mutation.target === this.table || this.colgroup.contains(mutation.target as Node))
        )
    }

    private applyStyleAttributes(node: any) {
        const attrs = node.attrs
        const width = attrs.tableWidth || '100'
        this.table.setAttribute('data-table-width', width)
        this.table.setAttribute('data-table-style', attrs.tableStyle || 'default')
        this.table.setAttribute('data-table-align', attrs.tableAlign || 'left')
        this.table.setAttribute('data-zebra-rows', attrs.zebraRows ? 'true' : 'false')
        this.table.setAttribute('data-compact-mode', attrs.compactMode ? 'true' : 'false')

        // Override inline styles set by updateColumns
        // updateColumns sets table.style.width or table.style.minWidth which overrides CSS
        if (width !== '100') {
            this.table.style.width = width === 'auto' ? 'auto' : `${width}%`
            this.table.style.minWidth = ''
        }
    }
}

export const CustomTable = Table.extend({
    addAttributes() {
        return {
            tableWidth: {
                default: '100',
                parseHTML: (element: HTMLElement) => element.getAttribute('data-table-width') || '100',
                renderHTML: (attributes: Record<string, any>) => ({
                    'data-table-width': attributes.tableWidth || '100',
                }),
            },
            tableStyle: {
                default: 'default',
                parseHTML: (element: HTMLElement) => element.getAttribute('data-table-style') || 'default',
                renderHTML: (attributes: Record<string, any>) => ({
                    'data-table-style': attributes.tableStyle || 'default',
                }),
            },
            tableAlign: {
                default: 'left',
                parseHTML: (element: HTMLElement) => element.getAttribute('data-table-align') || 'left',
                renderHTML: (attributes: Record<string, any>) => ({
                    'data-table-align': attributes.tableAlign || 'left',
                }),
            },
            zebraRows: {
                default: false,
                parseHTML: (element: HTMLElement) => element.getAttribute('data-zebra-rows') === 'true',
                renderHTML: (attributes: Record<string, any>) => ({
                    'data-zebra-rows': attributes.zebraRows ? 'true' : 'false',
                }),
            },
            compactMode: {
                default: false,
                parseHTML: (element: HTMLElement) => element.getAttribute('data-compact-mode') === 'true',
                renderHTML: (attributes: Record<string, any>) => ({
                    'data-compact-mode': attributes.compactMode ? 'true' : 'false',
                }),
            },
        }
    },

    addOptions() {
        return {
            ...this.parent?.(),
            View: StyledTableView,
        } as any
    },

    addCommands() {
        return {
            ...this.parent?.(),
            setTableStyle:
                (attrs: TableStyleAttrs) =>
                    ({ tr, state, dispatch }: any) => {
                        const { selection } = state
                        const pos = selection.$from
                        const tableNode = findParentNodeClosestToPos(pos, (node: any) => {
                            return node.type.name === 'table'
                        })
                        if (!tableNode) return false
                        if (dispatch) {
                            const newAttrs = { ...tableNode.node.attrs, ...attrs }
                            tr.setNodeMarkup(tableNode.pos, undefined, newAttrs)
                        }
                        return true
                    },
        }
    },
})
