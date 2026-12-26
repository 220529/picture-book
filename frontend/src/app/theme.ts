import type {ThemeConfig} from 'antd'

export const theme:ThemeConfig={
  token:{
    colorPrimary:'#236552',colorSuccess:'#30835c',colorInfo:'#236552',colorInfoBg:'#f0f8f2',colorInfoBorder:'#d6ebdd',
    colorText:'#223f36',colorTextSecondary:'#6a776e',colorBorder:'#dce3da',
    colorBgLayout:'#f8f8f3',colorBorderSecondary:'#e5e9e1',colorError:'#b84b35',
    fontFamily:'-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif',
    borderRadius:10,borderRadiusLG:18,fontSize:15,controlHeight:40,controlHeightLG:46
  },
  components:{
    Layout:{siderBg:'#fff',headerBg:'#fff'},
    Menu:{itemHeight:48,itemSelectedBg:'#e5f2e9',itemSelectedColor:'#155640',iconSize:19},
    Card:{bodyPadding:24,headerFontSize:18},
    Button:{primaryShadow:'none',defaultShadow:'none',fontWeight:550},
    Modal:{borderRadiusLG:20},
    Progress:{defaultColor:'#3f9167'}
  }
}
